import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';

test('streamed shots match frame-by-frame playback and load a bounded set of images', {
  skip: !process.env.STORYSTUDIO_UI_TEST && 'enable Playwright render tests',
  timeout: 60000,
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const icon = join(import.meta.dirname, '../public/mark.svg');
  // Serve actual renderer modules and a local stand-in sprite without studio state.
  let retry = 0;
  await page.route('**/*', async route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (file === 'media/retry.svg' && retry++ === 0) return route.fulfill({ status: 404 });
    if (file.startsWith('media/')) return route.fulfill({ path: icon, contentType: 'image/svg+xml' });
    if (!/^\w+\.(html|mjs|svg)$/.test(file)) return route.abort();
    const contentType = file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'image/svg+xml';
    return route.fulfill({ path: join(import.meta.dirname, '../public', file), contentType });
  });
  await page.goto('http://127.0.0.1/render.html');

  const stats = await page.evaluate(async () => {
    const { parseScript, timeline } = await import('/director.mjs');
    const project = parseScript('# 车站\n你：哪一站？\n小满：下一站。\n你：还早。\n小满：等等。');
    for (const actor of project.actors) actor.sprites = { neutral: actor.id + '.svg' };
    const [scene] = project.scenes;
    for (const [i, line] of scene.lines.entries()) {
      line.duration = [1.003, 1.9, 2.277, .82][i];
      line.motion = ['shake', 'bounce', 'lean', 'nod'][i];
    }
    scene.lines[2].text += '\n' + '等下一班车。'.repeat(40);
    const still = { ...scene.lines[0], motion: 'none', duration: .5 };
    project.scenes.push({ backdrop: 'sunset', lines: [still] }, { bg: 'station.svg', lines: [still] });
    const counts = [];
    for (const fps of [24, 30]) {
      const frames = Math.ceil(timeline(project).duration * fps);
      await window.prepare(project, 320, 180);
      const reference = Array.from({ length: frames }, (_, i) => window.frameAt(i / fps));
      await window.prepare(project, 320, 180, { streaming: true });
      let runs = 0;
      for (let i = 0; i < frames;) {
        const { data, repeat } = await window.frameRun(i, fps);
        if (repeat < 1 || repeat > frames - i) throw new Error('invalid frame run');
        for (let j = 0; j < repeat; j++) {
          if (reference[i + j] !== data) throw new Error('mismatched JPEG at ' + (i + j) + '/' + fps);
        }
        if (i >= 6 * fps && repeat !== 1) throw new Error('skipped a dynamic backdrop frame');
        runs++;
        i += repeat;
      }
      counts.push({ frames, runs });
    }
    return counts;
  });
  for (const { frames, runs } of stats) assert.ok(runs < frames);

  const decodes = await page.evaluate(async () => {
    const { parseScript } = await import('/director.mjs');
    const project = parseScript('# 车站\n你：哪一站？\n小满：下一站。');
    const line = { ...project.scenes[0].lines[0], duration: 1 };
    project.scenes = Array.from({ length: 200 }, (_, i) => ({ bg: 'shot-' + i + '.svg', lines: [line] }));
    const decode = Image.prototype.decode;
    let total = 0;
    Image.prototype.decode = function () { total++; return decode.call(this); };
    await window.prepare(project, 320, 180, { streaming: true });
    const initial = total;
    const first = await window.frameRun(0, 24);
    for (const shot of [4, 8, 12]) await window.frameRun(24 * shot, 24);
    const after = total;
    const back = await window.frameRun(0, 24);
    return { initial, after, reloaded: total - after, identical: first.data === back.data };
  });
  assert.deepEqual(decodes, { initial: 4, after: 16, reloaded: 4, identical: true });

  // A transient failure must not poison subsequent preloads from the same page.
  await page.evaluate(async () => {
    const { parseScript } = await import('/director.mjs');
    const project = parseScript('# 场景\n你：重试？\n小满：重试。');
    project.scenes[0].bg = 'retry.svg';
    try { await window.prepare(project, 320, 180); }
    catch (error) { if (!error.message.includes('retry.svg')) throw error; }
    await window.prepare(project, 320, 180);
  });
  assert.equal(retry, 2);
});
