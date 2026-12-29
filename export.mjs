import { execFile, spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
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

const installPlaywright = '未找到 Playwright，请在星幕目录运行 npm install --no-save playwright。';
const installBrowser = '无法启动浏览器，请安装 Chrome、Edge 或运行 npx playwright install chromium。';
const installFFmpeg = '无法运行 FFmpeg，请检查 PATH 或 .env 中的 FFMPEG_PATH。';
const checkChrome = '无法启动指定浏览器，请检查 .env 中的 CHROME_PATH。';

async function launchBrowser(signal, timeout) {
  const require = createRequire(import.meta.url);
  const runtime = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  let playwright = process.env.PLAYWRIGHT_PATH;
  if (!playwright) {
    try { playwright = require.resolve('playwright'); }
    catch { playwright = runtime; }
  }
  let chromium;
  try { ({ chromium } = require(playwright)); }
  catch (cause) { throw new Error(installPlaywright, { cause }); }
  const executablePath = process.env.CHROME_PATH;
  const opts = { headless: true, timeout };
  if (executablePath) {
    try { return await chromium.launch({ ...opts, executablePath }); }
    catch (cause) { throw new Error(checkChrome, { cause }); }
  }
  for (const channel of ['msedge', 'chrome']) {
    signal?.throwIfAborted();
    try { return await chromium.launch({ ...opts, channel }); }
    catch { /* Try the next installed browser, then Playwright's own Chromium. */ }
  }
  signal?.throwIfAborted();
  try { return await chromium.launch(opts); }
  catch (cause) { throw new Error(installBrowser, { cause }); }
}

async function withPage(signal, viewport, run, timeout) {
  signal?.throwIfAborted();
  const browser = await launchBrowser(signal, timeout);
  let closing, ready = false, fallback;
  const close = () => closing ??= browser.close().catch(() => {});
  // On Windows, closing Chromium before its first page has initialized can
  // stall shutdown. Let that page settle, but still close a stuck launch.
  function cancel() {
    if (ready) close();
    else fallback = setTimeout(close, 2000);
  }
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  try {
    const page = await browser.newPage({ viewport });
    ready = true;
    signal?.throwIfAborted();
    return await run(page);
  } finally {
    clearTimeout(fallback);
    signal?.removeEventListener('abort', cancel);
    await close();
  }
}

// Only the application's browser and FFmpeg are involved in preflight. No project
// files, network requests or speech generation are required.
async function probeMovie(signal) {
  let frame, browser, encoder;
  try {
    frame = await withPage(signal, { width: 16, height: 16 }, async page => {
      const data = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        canvas.getContext('2d', { alpha: false }).fillRect(0, 0, 16, 16);
        return canvas.toDataURL('image/jpeg', .95);
      });
      return jpegBuffer(data, 0);
    }, 4000);
  } catch (error) {
    browser = [installPlaywright, checkChrome].includes(error.message) ? error.message : installBrowser;
  }
  signal.throwIfAborted();
  if (browser) {
    // Without an image we can still identify a missing FFmpeg separately.
    try {
      const { stdout } = await promisify(execFile)(process.env.FFMPEG_PATH || 'ffmpeg',
        ['-hide_banner', '-encoders'], { windowsHide: true, signal, timeout: 4000 });
      if (!/^\s*V\S*\s+libx264\s/m.test(stdout) || !/^\s*A\S*\s+aac\s/m.test(stdout))
        encoder = '需要同时支持 libx264 和 AAC 编码的 FFmpeg。';
    } catch { encoder = installFFmpeg; }
  } else {
    try {
      // Use the same pipe, audio padding, encoders and MP4 muxer as a real export.
      const temp = await mkdtemp(join(tmpdir(), 'starcurtain-check-'));
      try {
        const pcm = join(temp, 'audio.pcm');
        const movie = join(temp, 'test.mp4');
        await prepareAudio(pcm, [], signal);
        await encodeMovie([frame], 1, 24, pcm, movie, AbortSignal.any([signal, AbortSignal.timeout(4000)]));
        if (!(await lstat(movie)).size) throw new Error('试导出文件为空');
      } finally {
        await rm(temp, { recursive: true, force: true, maxRetries: 3 });
      }
    } catch (error) {
      encoder = error.message === installFFmpeg ? installFFmpeg
        : 'FFmpeg 试导出失败，请检查 libx264、AAC、apad 支持和临时目录写入权限。';
    }
  }
  signal.throwIfAborted();
  return { browser, encoder };
}

// Share simultaneous checks only. Abort the probe when its last caller cancels.
let checking;
export async function checkMovieDependencies({ signal } = {}) {
  signal?.throwIfAborted();
  const key = JSON.stringify([process.env.FFMPEG_PATH, process.env.PLAYWRIGHT_PATH, process.env.CHROME_PATH]);
  if (checking?.key !== key || checking.controller.signal.aborted) {
    const controller = new AbortController();
    const result = probeMovie(controller.signal).finally(() => {
      if (checking?.result === result) checking = undefined;
    });
    checking = { key, controller, result, callers: 0 };
  }
  const probe = checking;
  probe.callers++;
  const onAbort = () => { if (--probe.callers === 0) probe.controller.abort(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const { browser, encoder } = await probe.result;
    signal?.throwIfAborted();
    const issues = [encoder, browser].filter(Boolean);
    return { ready: !issues.length, ffmpeg: !encoder, browser: !browser, issues };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

// Backpressure keeps memory bounded. Wait for both the pipe and the process before cleanup.
async function ffmpeg(args, signal, { input, output }) {
  signal?.throwIfAborted();
  const binary = process.env.FFMPEG_PATH || 'ffmpeg';
  let child;
  try {
    child = spawn(binary, ['-nostdin', '-v', 'error', '-xerror', ...args], {
      stdio: [input ? 'pipe' : 'ignore', output ? 'pipe' : 'ignore', 'pipe'], windowsHide: true, signal,
    });
  } catch (cause) {
    signal?.throwIfAborted();
    throw new Error(installFFmpeg, { cause });
  }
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
    if (['ENOENT', 'EACCES', 'EPERM'].includes(failure?.code)) throw new Error(installFFmpeg, { cause: failure });
    throw failure || error;
  }
}

async function prepareAudio(path, clips, signal, onProgress) {
  // One silent stereo sample is sufficient for a completely silent film.
  // Positioned writes leave holes between clips. FFmpeg pads the final gap.
  await writeFile(path, Buffer.alloc(bytesPerSample), { flag: 'wx' });
  const decoded = new Map();
  for (const [index, clip] of clips.entries()) {
    signal?.throwIfAborted();
    if (!(await lstat(clip.file)).isFile()) throw new Error('配音必须是本地文件');
    const start = clip.start * bytesPerSample;
    const length = clip.samples * bytesPerSample;
    const prior = decoded.get(clip.file);
    const out = () => createWriteStream(path, { flags: 'r+', start });
    if (prior && (prior.complete || prior.bytes >= length)) {
      // Repeated takes are already in our private PCM. Copy only their samples,
      // never the pause or the following line. Source and destination don't overlap.
      const bytes = Math.min(prior.bytes, length);
      if (bytes) await pipeline(createReadStream(path, {
        start: prior.start, end: prior.start + bytes - 1,
      }), out(), { signal });
    } else {
      let sink;
      await ffmpeg([
        '-protocol_whitelist', 'file', '-f', clip.format, '-i', clip.file, '-map', '0:a:0',
        '-af', `aresample=${rate},atrim=end_sample=${clip.samples}`, '-ac', '2', '-f', 's16le', 'pipe:1',
      ], signal, { output: () => (sink = out()) });
      // A clip trimmed at an earlier line boundary must be decoded again if
      // a later line needs more of it.
      decoded.set(clip.file, { start, bytes: sink.bytesWritten, complete: sink.bytesWritten < length });
    }
    onProgress(0.1 * ((index + 1) / clips.length));
  }
}

function jpegBuffer(data, index) {
  const prefix = 'data:image/jpeg;base64,';
  if (!data?.startsWith(prefix) || data.length === prefix.length)
    throw new Error(`第 ${index + 1} 帧没有返回有效的 JPEG`);
  return Buffer.from(data.slice(prefix.length), 'base64');
}

function encodeMovie(input, frames, fps, pcm, movie, signal) {
  return ffmpeg([
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0',
    '-f', 's16le', '-ar', String(rate), '-ac', '2', '-i', pcm,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '17',
    '-af', `apad=whole_len=${Math.round(frames * rate / fps)}`, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', movie,
  ], signal, { input });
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
  try {
    await prepareAudio(pcm, clips, signal, onProgress);
    await withPage(signal, { width, height }, async page => {
      const response = await page.goto(url.href);
      if (!response?.ok()) throw new Error('无法打开导出页面');
      await page.evaluate(args => window.prepare(...args), [project, width, height, { streaming: true }]);
      onProgress(0.1);
      async function* images() {
        for (let i = 0; i < frames;) {
          signal?.throwIfAborted();
          const { data, repeat } = await page.evaluate(async ([index, rate]) => window.frameRun
            ? window.frameRun(index, rate)
            : { data: await window.frameAt(index / rate), repeat: 1 }, [i, fps]);
          if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('导出帧数无效');
          const image = jpegBuffer(data, i);
          const end = Math.min(i + repeat, frames);
          while (i < end) {
            signal?.throwIfAborted();
            yield image;
            i++;
            onProgress(0.1 + 0.88 * i / frames);
          }
        }
      }
      await encodeMovie(images(), frames, fps, pcm, movie, signal);
    });
    signal?.throwIfAborted();
    await rename(movie, output);
    onProgress(1);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
