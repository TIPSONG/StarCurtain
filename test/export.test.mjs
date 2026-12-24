import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFile, mkdir, mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import test from 'node:test';
import { renderMovie } from '../export.mjs';
import { mediaDir, validName } from '../project.mjs';

const options = {
  width: 320, height: 180, fps: 10, origin: 'http://127.0.0.1',
  output: join(tmpdir(), 'invalid-render.mp4'),
};
const project = (...lines) => ({ scenes: [{ lines }] });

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
  window.prepare = async (project, width, height) => {
    if (!project.scenes[0].lines.length) throw new Error('missing lines')
    canvas.width = width
    canvas.height = height
  }
  window.frameAt = async time => {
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
    { duration: 0.5 }, { duration: 1, audio: voice }, { duration: 0.5 },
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
  assert.equal(Number(video.nb_frames), 35);
  assert.equal(audio.codec_name, 'aac');
  assert.equal(audio.sample_rate, '48000');
  assert.ok(Math.abs(Number(audio.duration) - 3.5) < 0.03);
  const pcm = execFileSync(ff, ['-v', 'error', '-i', output, '-vn', '-ac', '1', '-f', 's16le', 'pipe:1']);
  const silent = (a, b) => pcm.subarray(a * 96000, b * 96000).every(byte => byte === 0);
  assert.ok(silent(0, 0.4) && silent(1.6, 1.9) && silent(3.1, 3.4));
  assert.ok(!silent(0.5, 1.5) && !silent(2, 3));

  const controller = new AbortController();
  await assert.rejects(renderMovie({
    ...job, output: join(dir, 'stop.mp4'), signal: controller.signal,
    onProgress: value => { if (value > 0.25) controller.abort(); },
  }), { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), ['movie.mp4']);
});
