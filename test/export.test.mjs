import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFile, mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import test from 'node:test';
import { checkMovieDependencies, renderMovie } from '../export.mjs';
import { mediaDir, validName } from '../project.mjs';

const options = {
  width: 320, height: 180, fps: 10, origin: 'http://127.0.0.1',
  output: join(tmpdir(), 'invalid-render.mp4'),
};
const project = (...lines) => ({ scenes: [{ lines }] });

test('concurrent preflight shares a browser, isolates abort and rechecks failures', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'story-preflight-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const key of ['FFMPEG_PATH', 'PLAYWRIGHT_PATH', 'CHROME_PATH']) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }
  process.env.FFMPEG_PATH = join(dir, 'missing-ffmpeg');
  process.env.CHROME_PATH = join(dir, 'missing-browser');
  process.env.PLAYWRIGHT_PATH = join(dir, 'playwright.cjs');
  await writeFile(process.env.PLAYWRIGHT_PATH, `
    exports.opened = exports.closed = 0
    exports.events = []
    exports.chromium = { launch: async () => {
      exports.opened++
      if (exports.fail) throw new Error(process.env.CHROME_PATH)
      return {
        newPage: async () => {
          exports.events.push('creating')
          exports.onCreate?.()
          await Promise.resolve()
          exports.events.push('ready')
          return { evaluate: async () => {
            exports.events.push('render')
            return 'data:image/jpeg;base64,AAAA'
          }}
        },
        close: async () => { exports.events.push('closed'); exports.closed++ },
      }
    }}
  `);
  const stub = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH);
  await assert.rejects(checkMovieDependencies({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(stub.opened, 0);
  const controller = new AbortController();
  const aborted = checkMovieDependencies({ signal: controller.signal });
  const second = checkMovieDependencies();
  controller.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  const result = await second;
  assert.equal(result.ready, false);
  assert.equal(result.ffmpeg, false);
  assert.equal(result.browser, true);
  assert.match(result.issues.join(), /FFMPEG_PATH/);
  assert.equal(stub.opened, 1);
  assert.equal(stub.closed, 1);

  const alone = new AbortController();
  stub.events.length = 0;
  const pending = checkMovieDependencies({ signal: alone.signal });
  alone.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(stub.opened, 2);
  assert.equal(stub.closed, 2);
  assert.deepEqual(stub.events, ['creating', 'ready', 'closed']);

  const creating = new AbortController();
  stub.events.length = 0;
  stub.onCreate = () => creating.abort();
  await assert.rejects(checkMovieDependencies({ signal: creating.signal }), { name: 'AbortError' });
  assert.deepEqual(stub.events, ['creating', 'ready', 'closed']);
  assert.equal(stub.closed, 3);

  stub.fail = true;
  const retry = await checkMovieDependencies();
  assert.equal(retry.browser, false);
  assert.equal(retry.issues.length, 2);
  assert.match(retry.issues.join(), /CHROME_PATH/);
  assert.ok(!retry.issues.join().includes(dir));
  assert.equal(stub.opened, 4);
  process.env.PLAYWRIGHT_PATH = join(dir, 'missing-module');
  assert.match((await checkMovieDependencies()).issues.join(), /Playwright/);
});

test('rejects unsafe media names, invalid time and invalid geometry before launching', async () => {
  for (const audio of ['../a.wav', 'a\\b.wav', 'http://x/a.wav', 'C:a.wav', 'nul.wav', 'x.png', '..']) {
    await assert.rejects(renderMovie({ ...options, project: project({ duration: 2, audio }) }), /配音/);
  }
  await assert.rejects(renderMovie({ ...options, project: project({ duration: Infinity }) }), /时长/);
  await assert.rejects(renderMovie({ ...options, project: project() }), /台词/);
  await assert.rejects(renderMovie({ ...options, width: 321 }), /宽高/);
  await assert.rejects(renderMovie({ ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
});

// Exercise the actual page contract without depending on the UI or starting a studio instance.
const page = `<!doctype html><canvas></canvas><script>
  const canvas = document.querySelector('canvas')
  let n = 0
  let invalidFrame
  window.prepare = async (project, width, height) => {
    if (!project.scenes[0].lines.length) throw new Error('missing lines')
    canvas.width = width
    canvas.height = height
    invalidFrame = project.invalidFrame
    if (project.scenes[0].lines.length === 1) window.frameRun = async (index, fps) => {
      if (index !== 0 || fps !== 10) throw new Error('unexpected frame run')
      return { data: await window.frameAt(0), repeat: 11 }
    }
  }
  window.frameAt = async time => {
    if (n === invalidFrame) return 'data:,'
    if (time !== n++ / 10) throw new Error('unexpected frame time')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = time < 1 ? 'white' : 'black'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg')
  }
</script>`;

// Opt in with a local speech WAV audible in the first second, longer than one second.
// A bare filename selects data/media, a path is copied temporarily under a unique name.
const fixture = process.env.STORYSTUDIO_TEST_VOICE;
test('exports H.264 + AAC, trims voice at line boundaries and cleans up on abort',
    { skip: !fixture && 'set STORYSTUDIO_TEST_VOICE to a local WAV', timeout: 60000 }, async t => {
  const ff = process.env.FFMPEG_PATH || 'ffmpeg';
  assert.equal(extname(fixture).toLowerCase(), '.wav');
  assert.deepEqual(await checkMovieDependencies(), { ready: true, ffmpeg: true, browser: true, issues: [] });
  let voice = fixture;
  if (!validName(fixture)) {
    voice = 'test-' + randomUUID() + '.wav';
    const copy = join(mediaDir, voice);
    await mkdir(mediaDir, { recursive: true });
    await copyFile(fixture, copy, constants.COPYFILE_EXCL);
    t.after(() => unlink(copy));
  }
  const dir = await mkdtemp(join(tmpdir(), 'story-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = createServer((req, res) => {
    res.writeHead(req.url === '/render.html' ? 200 : 404, { 'Content-Type': 'text/html' });
    res.end(page);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const output = join(dir, 'movie.mp4');
  const job = { ...options, output, origin, project: project(
    // A clipped first take must not shorten the two later, identical takes.
    { duration: 0.5 }, { duration: 0.2, audio: voice }, { duration: 0.3 },
    { duration: 1, audio: voice }, { duration: 0.5 },
    { duration: 1, audio: voice }, { duration: 0.47 },
  ) };
  const progress = [];
  await renderMovie({ ...job, onProgress: value => progress.push(value) });
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.deepEqual(progress, progress.toSorted((a, b) => a - b));
  const probe = process.env.FFPROBE_PATH || join(dirname(ff), 'ffprobe');
  const { streams } = JSON.parse(execFileSync(probe, ['-v', 'error', '-show_streams', '-of', 'json', output]));
  const [video, audio] = streams;
  assert.equal(video.codec_name, 'h264');
  assert.equal(video.width, options.width);
  assert.equal(video.height, options.height);
  assert.equal(Number(video.nb_frames), 40);
  assert.equal(audio.codec_name, 'aac');
  assert.equal(audio.sample_rate, '48000');
  assert.ok(Math.abs(Number(audio.duration) - 4) < 0.03);
  const pcm = execFileSync(ff, ['-v', 'error', '-i', output, '-vn', '-ac', '1', '-f', 's16le', 'pipe:1']);
  const silent = (a, b) => pcm.subarray(a * 96000, b * 96000).every(byte => byte === 0);
  assert.ok(silent(0, 0.4) && silent(0.8, 0.9) && silent(2.1, 2.4) && silent(3.6, 3.9));
  assert.ok(!silent(1, 2) && !silent(2.5, 3.5));

  const controller = new AbortController();
  await assert.rejects(renderMovie({
    ...job, output: join(dir, 'stop.mp4'), signal: controller.signal,
    onProgress: value => { if (value > 0.25) controller.abort(); },
  }), { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), ['movie.mp4']);

  // A renderer failure after encoding has started must not replace an earlier film.
  const saved = await readFile(output);
  const broken = project({ duration: .2 }, { duration: .2 });
  broken.invalidFrame = 1;
  await assert.rejects(renderMovie({ ...job, project: broken }), /JPEG/);
  assert.deepEqual(await readdir(dir), ['movie.mp4']);
  assert.ok(saved.equals(await readFile(output)));

  const mute = join(dir, 'silent.mp4');
  await renderMovie({ ...job, output: mute, project: project({ duration: 1.04 }) });
  const silentVideo = JSON.parse(execFileSync(probe, ['-v', 'error', '-show_streams', '-of', 'json', mute])).streams[0];
  assert.equal(Number(silentVideo.nb_frames), 11);
  const silentAudio = execFileSync(ff, ['-v', 'error', '-i', mute, '-vn', '-ac', '1', '-f', 's16le', 'pipe:1']);
  assert.ok(Math.abs(silentAudio.length / 96000 - 1.1) < 0.03);
  assert.ok(silentAudio.every(byte => byte === 0));
});
