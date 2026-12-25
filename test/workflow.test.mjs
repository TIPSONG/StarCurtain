import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, unlink } from 'node:fs/promises'
import { dispatch } from '../mcp.mjs'

test('editor and MCP share persisted assignments, scene jobs, cancellation and subtitle timing', {
  skip: !process.env.STORYSTUDIO_UI_TEST && 'set STORYSTUDIO_UI_TEST=1 with Playwright installed',
  timeout: 75000
}, async t => {
  const require = createRequire(import.meta.url)
  const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright')
  const dir = await mkdtemp(join(tmpdir(), 'starcurtain-editor-'))
  let child, browser, page
  async function shot(name) {
    const out = process.env.STORYSTUDIO_UI_SHOTS
    if (!out) return
    await mkdir(out, {recursive:true})
    await page.screenshot({path:join(out, name+'.png')})
  }
  t.after(async () => {
    if (t.error && page) await shot('error').catch(()=>{})
    await browser?.close()
    if (child && child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    await rm(dir, {recursive:true,force:true,maxRetries:3})
  })
  for (const f of ['example.txt','public','server.mjs','project.mjs','export.mjs','voices.mjs','dubbing.mjs']) {
    await cp(join(import.meta.dirname,'..',f),join(dir,f),{recursive:true})
  }
  const fixture = new URL('./fixtures/voice-service.mjs',import.meta.url)
  child = spawn(process.execPath, ['--import',fixture.href,'server.mjs'], {
    cwd:dir, env:{...process.env, STUDIO_PORT:'0'}, stdio:['ignore','pipe','inherit'], windowsHide:true
  })
  const [data] = await once(child.stdout,'data',{signal:AbortSignal.timeout(8000)})
  const origin = data.toString().trim().split(/\s+/).at(-1)
  const port = +new URL(origin).port
  async function call(name,args={}) {
    const result = await dispatch(JSON.stringify({
      id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'studio_'+name,arguments:args}
    }), port)
    assert.ok(!result.result.isError,result.result.content[0].text)
    return JSON.parse(result.result.content[0].text)
  }
  const read = () => call('read',{id:'example'})
  assert.equal(await call('status',{id:'current'}), null)
  const browserPath = process.env.CHROME_PATH
  browser = await chromium.launch({headless:true,executablePath:browserPath})
  page = await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const act = name => page.locator('[data-act="'+name+'"]').first().click()
  await page.goto(origin)
  await page.waitForSelector('.line')
  await shot('studio')
  await writeFile(join(dir,'offline'),'')
  await act('dub')
  await page.waitForSelector('#dub-retry')
  await shot('offline')
  await unlink(join(dir,'offline'))
  await page.click('#dub-retry')
  await page.waitForSelector('#dub-start')
  assert.equal(await page.isDisabled('#dub-start'),true)
  const select = (name,id)=>page.getByLabel(name+'音色',{exact:true}).selectOption(id)
  await select('小满','p1')
  await select('你','p2')
  await select('旁白','p3')
  await page.click('#dub-scene')
  assert.match(await page.textContent('#dub-start'),/4 句/)
  await shot('roles')
  await page.setViewportSize({width:375,height:812})
  assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1))
  await shot('roles-mobile')
  await page.click('#dub-save')
  await page.waitForSelector('dialog',{state:'hidden'})
  const p = await read()
  assert.equal(p.narratorVoiceId,'p3')
  assert.deepEqual(p.actors.map(a=>a.voiceId),['p1','p2'])
  const plan = await call('dub',{id:p.id,revision:p.revision})
  assert.equal(plan.total,7)
  assert.equal(plan.preview,true)
  await page.reload()
  await page.waitForSelector('.line',{state:'attached'})
  await page.setViewportSize({width:1280,height:720})
  await act('dub')
  await page.click('#dub-scene')
  await writeFile(join(dir,'slow'),'')
  await page.click('#dub-start')
  await page.waitForSelector('#dub-stop')
  await page.reload()
  await page.waitForSelector('#dub-stop')
  await page.waitForFunction(()=>document.querySelector('.dub-process progress').value>0)
  await shot('progress')
  await page.click('#dub-stop')
  await page.waitForSelector('#dub-again')
  const partly = await read()
  assert.equal(partly.scenes[0].lines.filter(l=>l.audio).length,1)
  await unlink(join(dir,'slow'))
  await page.click('#dub-again')
  await page.waitForSelector('#dub-scene[aria-pressed=true]')
  assert.match(await page.textContent('#dub-start'),/3 句/)
  await page.click('#dub-start')
  await page.click('#dub-finish')
  await page.waitForSelector('[data-act=listen]')
  const part = await read()
  assert.equal(part.scenes[0].lines.filter(l=>l.audio).length,4)
  assert.equal(part.scenes[1].lines.filter(l=>l.audio).length,0)
  assert.equal(part.scenes[0].lines[0].duration,.85)
  await act('tts')
  await page.waitForSelector('#dub-speak')
  assert.equal(await page.inputValue('#dub-profile select'),'p3')
  await page.click('#dub-speak')
  await page.waitForSelector('dialog',{state:'hidden'})
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  const latest = await read()
  const job = await call('dub',{id:p.id,revision:latest.revision,confirm:true})
  assert.equal(job.total,3)
  async function finish(job) {
    for(let i=0;i<60;i++){
      const s = await call('status',{id:job.id})
      if (s.status==='running') { await page.waitForTimeout(100); continue }
      assert.equal(s.status,'done',s.error)
      return s
    }
    assert.fail('job did not finish')
  }
  await finish(job)
  const final = await read()
  assert.equal(final.scenes.flatMap(s=>s.lines).filter(l=>l.audio).length,7)
  const stale = await fetch(origin+'/api/export',{method:'POST',body:JSON.stringify({project:latest,format:'srt'})})
  assert.equal(stale.status,400)
  assert.match((await stale.json()).error,/别处更新/)
  await act('export')
  await page.waitForSelector('#format')
  assert.match(await page.textContent('dialog'),/7 句有声/)
  await act('close')
  const subtitles = await finish(await call('export',{id:p.id,format:'srt'}))
  const srt = await fetch(subtitles.url).then(r=>r.text())
  assert.match(srt,/00:00:05,100 --> 00:00:05,950/)
  assert.deepEqual(errors,[])
})
