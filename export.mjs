import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { mediaDir, validName } from './project.mjs';
import { timeline } from './public/director.mjs';

const rate = 48000;
const bytesPerSample = 4; // stereo signed 16-bit PCM
const formats = { '.wav': 'wav', '.mp3': 'mp3', '.m4a': 'mov', '.ogg': 'ogg', '.flac': 'flac' };

function plan(project, fps) {
  const clips = [];
  const { entries, duration } = timeline(project);
  for (const { line, start, end } of entries) {
    if (end <= start) throw new Error('每句时长必须大于零');
    if (!line.audio) continue;
    const name = line.audio;
    if (!validName(name)) throw new Error('配音文件名无效');
    const format = formats[extname(name).toLowerCase()];
    if (!format) throw new Error('不支持的配音格式');
    const offset = Math.round(start * rate);
    clips.push({ file: join(mediaDir, name), format, start: offset, samples: Math.round(end * rate) - offset });
  }
  // Round only at absolute boundaries to avoid accumulating a frame of error per line.
  const frames = Math.ceil(duration * fps - 1e-8);
  if (!Number.isSafeInteger(frames) || frames < 1) throw new Error('没有可导出的有效台词');
  return { clips, frames };
}

async function launchBrowser() {
  const require = createRequire(import.meta.url);
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  let playwright = process.env.PLAYWRIGHT_PATH;
  if (!playwright) {
    try { playwright = require.resolve('playwright'); }
    catch { playwright = runtime; }
  }
  const { chromium } = require(playwright);
  const executablePath = process.env.CHROME_PATH;
  if (executablePath) return chromium.launch({ executablePath, headless: true });
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true }); }
    catch { /* Try the next installed browser, then Playwright's own Chromium. */ }
  }
  return chromium.launch({ headless: true });
}

// Backpressure keeps memory bounded. Wait for both the pipe and the process before cleanup.
async function ffmpeg(args, signal, { input, output }) {
  signal?.throwIfAborted();
  const binary = process.env.FFMPEG_PATH || 'ffmpeg';
  const child = spawn(binary, ['-nostdin', '-v', 'error', '-xerror', ...args], {
    stdio: [input ? 'pipe' : 'ignore', output ? 'pipe' : 'ignore', 'pipe'], windowsHide: true, signal,
  });
  let diagnostics = '';
  let failure;
  child.stderr.setEncoding('utf8').on('data', data => { diagnostics = (diagnostics + data).slice(-2048); });
  const done = new Promise((resolve, reject) => {
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`FFmpeg 导出失败（${code}） ${diagnostics.trim()}`));
      else resolve();
    });
  });
  const pipe = input ? pipeline(input, child.stdin, { signal }) : pipeline(child.stdout, output(), { signal });
  try {
    await Promise.all([done, pipe]);
  } catch (error) {
    child.kill();
    await Promise.allSettled([done, pipe]);
    signal?.throwIfAborted();
    throw failure || error;
  }
}

async function prepareAudio(path, clips, samples, signal, onProgress) {
  // Unwritten ranges stay silent, including pauses and the last fractional frame.
  // Decode one clip at a time so long scripts never overflow the OS command line.
  const pcm = await open(path, 'wx');
  try { await pcm.truncate(samples * bytesPerSample); }
  finally { await pcm.close(); }
  for (const [index, clip] of clips.entries()) {
    signal?.throwIfAborted();
    if (!(await lstat(clip.file)).isFile()) throw new Error('配音必须是本地文件');
    await ffmpeg([
      '-protocol_whitelist', 'file', '-f', clip.format, '-i', clip.file, '-map', '0:a:0',
      '-af', `aresample=${rate},atrim=end_sample=${clip.samples}`, '-ac', '2', '-f', 's16le', 'pipe:1',
    ], signal, { output: () => createWriteStream(path, { flags: 'r+', start: clip.start * bytesPerSample }) });
    onProgress(0.1 * (index + 1) / clips.length);
  }
}

export async function renderMovie({ project, origin, output, width, height, fps, onProgress = () => {}, signal }) {
  signal?.throwIfAborted();
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0) ||
      !Number.isFinite(fps) || fps <= 0) throw new Error('导出需要正偶数宽高与有效帧率');
  if (!isAbsolute(output) || extname(output).toLowerCase() !== '.mp4') throw new Error('需要 MP4 输出路径');
  const { clips, frames } = plan(project, fps);
  const url = new URL('/render.html', origin);
  onProgress(0);
  await mkdir(dirname(output), { recursive: true });
  const temp = await mkdtemp(join(dirname(output), '.render-'));
  const pcm = join(temp, 'audio.pcm');
  const movie = join(temp, 'movie.mp4');
  let browser;
  const closeBrowser = () => browser?.close().catch(() => {});
  try {
    await prepareAudio(pcm, clips, Math.round(frames * rate / fps), signal, onProgress);
    signal?.throwIfAborted();
    browser = await launchBrowser();
    signal?.addEventListener('abort', closeBrowser, { once: true });
    signal?.throwIfAborted();
    const page = await browser.newPage({ viewport: { width, height } });
    const response = await page.goto(url.href);
    if (!response?.ok()) throw new Error('无法打开导出页面');
    await page.evaluate(args => window.prepare(...args), [project, width, height]);
    onProgress(0.1);
    async function* images() {
      for (let i = 0; i < frames; i++) {
        signal?.throwIfAborted();
        const data = await page.evaluate(time => window.frameAt(time), i / fps);
        const prefix = 'data:image/jpeg;base64,';
        if (!data?.startsWith(prefix)) throw new Error(`第 ${i + 1} 帧没有返回 JPEG`);
        yield Buffer.from(data.slice(prefix.length), 'base64');
        onProgress(0.1 + 0.88 * (i + 1) / frames);
      }
    }
    await ffmpeg([
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0',
      '-f', 's16le', '-ar', String(rate), '-ac', '2', '-i', pcm,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '17',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', movie,
    ], signal, { input: images() });
    signal?.throwIfAborted();
    await rename(movie, output);
    onProgress(1);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', closeBrowser);
    await closeBrowser();
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
