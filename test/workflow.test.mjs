import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, unlink } from 'node:fs/promises'
import { dispatch } from '../mcp.mjs'

const options = {
  skip: !process.env.STORYSTUDIO_UI_TEST && 'set STORYSTUDIO_UI_TEST=1 with Playwright installed',
  timeout: 75000
}
async function editor(t, service) {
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
  for (const f of ['example.txt','public','server.mjs','project.mjs','export.mjs','voices.mjs','dubbing.mjs','author.mjs','mcp.mjs']) {
    await cp(join(import.meta.dirname,'..',f),join(dir,f),{recursive:true})
  }
  const fixture = new URL('./fixtures/'+service+'-service.mjs',import.meta.url)
  child = spawn(process.execPath, ['--import',fixture.href,'server.mjs'], {
    cwd:dir, env:{...process.env, STUDIO_PORT:'0', STUDIO_AI_URL:'', STUDIO_AI_MODEL:'', STUDIO_AI_KEY:''},
    stdio:['ignore','pipe','inherit'], windowsHide:true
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
  return { dir, shot, origin, call, read, page, errors, act }
}

test('editor and MCP share persisted assignments, scene jobs, cancellation and subtitle timing', options, async t => {
  const { dir, shot, origin, call, read, page, errors, act } = await editor(t,'voice')
  await shot('studio')
  await act('author')
  await page.waitForFunction(()=>document.querySelector('#author-service')?.textContent.includes('未配置模型'))
  assert.equal(await page.isVisible('#generate'),false)
  await page.fill('#author-idea','车站的最后一分钟')
  await page.click('#assistant summary')
  const task=await page.inputValue('#assistant-task')
  const handoff=JSON.parse(task.split('\n')[1])
  assert.equal(handoff.id,'example')
  assert.equal(handoff.idea,'车站的最后一分钟')
  assert.equal(handoff.useMemories,false)
  assert.equal(await page.textContent('#assistant-url'),origin+'/mcp')
  assert.ok((await call('author',handoff)).messages.length)
  assert.ok(!Object.hasOwn(handoff,'apply') && !Object.hasOwn(handoff,'confirm'))
  await shot('assistant')
  await page.click('#assistant summary')
  await page.click('#manual')
  await page.waitForSelector('#reply')
  await shot('manual')
  await act('close')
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

test('batch voices render the saved recording in one MP4 job, and retry needs no voices', {
  ...options, skip:options.skip||(!process.env.STORYSTUDIO_TEST_VOICE && 'enable FFmpeg integration to render MP4')
}, async t => {
  const {page,dir,act,shot,call,errors,origin}=await editor(t,'voice')
  const p=await call('create',{title:'两站路',script:'你：等我？\n小满：嗯。'})
  await act('projects')
  await page.click('[data-act=open][data-value="'+p.id+'"]')
  await act('dub')
  await page.getByLabel('小满音色',{exact:true}).selectOption('p1')
  await page.getByLabel('你音色',{exact:true}).selectOption('p2')
  await page.check('#dub-mp4')
  await page.click('#dub-scene')
  assert.equal(await page.isVisible('#dub-movie'),false)
  await page.click('#dub-all')
  await page.selectOption('#dub-fps','30')
  await page.setViewportSize({width:375,height:812})
  await shot('dub-mp4-mobile')
  assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1))
  await page.setViewportSize({width:1280,height:800})
  await shot('dub-mp4')
  const jobResponse=page.waitForResponse(r=>r.url().endsWith('/api/dub'))
  await page.click('#dub-start')
  const job=await (await jobResponse).json()
  assert.equal(job.exportMp4,true)
  assert.equal(job.fps,30)
  await page.waitForSelector('#dub-download',{timeout:40000})
  await shot('dub-ready')
  const saved=await call('read',{id:p.id})
  const state=await call('status',{id:job.id})
  assert.equal(state.status,'done',state.error)
  assert.equal(state.revision,saved.revision)
  assert.ok(saved.scenes[0].lines.every(l=>l.audio && l.audioDuration===.5))
  assert.equal(state.url,origin+await page.getAttribute('#dub-download','href'))
  const bytes=Buffer.from(await (await fetch(state.url)).arrayBuffer())
  assert.equal(bytes.toString('ascii',4,8),'ftyp')
  await page.click('#dub-finish')
  await act('export')
  await page.waitForSelector('#progress a')
  assert.equal(state.url,origin+await page.getAttribute('#progress a','href'))
  await act('close')
  await writeFile(join(dir,'offline'),'')
  const rerun=await call('dub',{id:p.id,revision:saved.revision,confirm:true,exportMp4:true})
  assert.equal(rerun.total,0)
  await page.reload()
  await page.waitForSelector('#dub-download',{timeout:30000})
  assert.equal((await call('status',{id:rerun.id})).status,'done')
  const spoken=await readFile(join(dir,'spoken.log'),'utf8')
  assert.equal(spoken.trim().split('\n').length,2)
  assert.deepEqual(errors,[])
})

test('imports, optional recall, model retry, manual direction, undo and MCP application', options, async t => {
  const { dir, shot, origin, call, read, page, errors, act } = await editor(t,'author')
  async function choose(selector, data) {
    const chooser = page.waitForEvent('filechooser')
    await page.click(selector)
    await (await chooser).setFiles({name:'data.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  }
  async function checkWidth() {
    assert.ok(await page.evaluate(()=>['header','dialog','#dialog'].every(q=>{
      const el=document.querySelector(q)
      return el.scrollWidth <= el.clientWidth+1
    })))
  }
  await act('author')
  await page.click('#memory')
  await choose('#import-memory',{ memories:[{source_character_name:'小满',text:'小满把车票藏在帽子里。'}] })
  await page.waitForFunction(()=>document.querySelector('#memories').value.includes('帽子'))
  await page.click('#write')
  await page.waitForSelector('#author-error')
  assert.match(await page.textContent('#author-error'), /先保存/)
  await page.click('#save-memory')
  await page.waitForSelector('dialog',{state:'hidden'})
  const source=await read()
  assert.equal(source.memories,undefined)
  assert.equal((await fetch(origin+'/api/projects/example').then(r=>r.json())).memories.length,1)
  await act('author')
  await page.fill('#author-idea','小满弄丢了车票')
  await page.check('#use-memory')
  await page.waitForSelector('#generate')
  await shot('author')
  for(const width of [320,375,768,940,1280]){
    await page.setViewportSize({width,height:780})
    await checkWidth()
    if(width===375) await shot('author-mobile')
  }
  await writeFile(join(dir,'retry'),'')
  await page.click('#generate')
  await page.waitForSelector('#retry')
  assert.match(await page.textContent('dialog'),/第 2 幕/)
  assert.equal((await call('list')).length,1)
  await unlink(join(dir,'retry'))
  await page.click('#retry')
  await page.waitForSelector('#apply-draft')
  await shot('review')
  assert.equal((await call('list')).length,1)
  await page.click('#apply-draft')
  await page.waitForSelector('dialog',{state:'hidden'})
  const [written]=await call('list')
  assert.equal(written.title,'口袋')
  assert.deepEqual(await read(),source)
  const project=await call('read',{id:written.id})
  assert.equal(project.scenes.length,2)
  assert.equal(project.scenes[0].lines[0].pause,.75)
  await act('lock')
  await act('author')
  await page.click('#direct')
  await page.click('#manual')
  await page.fill('#reply','{}')
  await page.click('#accept-reply')
  await page.waitForSelector('#author-error')
  const cue = {id:'line-2',emotion:'angry',motion:'shake',reaction:'sad',shot:'medium',pause:.5,direction:'回避视线。'}
  await page.fill('#reply',JSON.stringify({lines:[cue]}))
  await page.click('#accept-reply')
  await page.click('#apply-draft')
  await page.waitForSelector('dialog',{state:'hidden'})
  const directed = await call('read',{id:written.id})
  assert.equal(directed.scenes[0].lines[0].locked,true)
  assert.equal(directed.scenes[0].lines[1].motion,'shake')
  await act('undo')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  const undone = await call('read',{id:written.id})
  assert.equal(undone.scenes[0].lines[1].motion,'lean')
  const request={mode:'direct',sceneId:'scene-1',id:written.id,revision:undone.revision}
  const plan=await call('author',request)
  assert.equal(plan.messages.length,2)
  assert.equal(plan.memoryCount,0)
  assert.doesNotMatch(JSON.stringify(plan),/藏在帽子/)
  const optIn=await call('author',{...request,useMemories:true})
  assert.equal(optIn.memoryCount,1)
  assert.match(JSON.stringify(optIn),/藏在帽子/)
  for (const data of [
    {format:'kaibun-script-v1',title:'短篇',cast:['luna'],scenes:[{place:'站台',lines:[
      {speaker:'luna',zh:'等我吗？',ja:'待ってくれる？',emotion:'shy'},
      {speaker:'producer',zh:'当然。',ja:'もちろん。',emotion:'calm'}]}]},
    {format:'scproj',formatVersion:2,meta:{title:'重逢'},lines:[
      {speaker:'小满',text:'おかえり',zh:'回来啦？'},{speaker:'你',text:'嗯。'}]},
  ]) {
    await act('import')
    await choose('[data-act=external]',data)
    await page.waitForSelector('#create-json')
    await checkWidth()
    await shot(data.format)
    await page.click('#create-json')
    await page.waitForSelector('dialog',{state:'hidden'})
    assert.equal(await page.textContent('#title'),data.title||data.meta.title)
  }
  const result=await call('author',{...request,replies:[{lines:[cue]}],apply:true})
  assert.equal(result.project.memories,undefined)
  assert.equal(result.project.scenes.length,1)
  assert.equal(result.project.scenes[0].lines[1].motion,'shake')
  assert.deepEqual(errors,[])
})

test('manual whole-film direction resumes after a reload and applies both scenes in one save', options, async t => {
  const { page, read, act, errors, shot } = await editor(t,'voice')
  const requests = []
  page.on('request',r=>{
    if (r.method()==='POST' && new URL(r.url()).pathname==='/api/author') requests.push(r.postDataJSON())
  })
  await act('lock')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  const before = await read()
  assert.equal(before.scenes[0].lines[0].locked,true)
  const [first,second] = before.scenes
  async function submit(scene, direction) {
    await page.waitForSelector('#reply')
    const prompt = await page.inputValue('dialog textarea[readonly]')
    const data = JSON.parse(prompt.split('\n\n').at(-1))
    assert.equal(data.sceneId,scene.id)
    assert.deepEqual(data.lines.map(l=>l.id),scene.lines.map(l=>l.id))
    if (scene.lines.some(l=>l.locked)) assert.deepEqual(data.outputIds,scene.lines.filter(l=>!l.locked).map(l=>l.id))
    if (scene===second) assert.equal(data.previous.lastCue.direction,'等她看表。')
    const lines = scene.lines.filter(l=>!l.locked).map(({id})=>({
      id, emotion:'thinking', motion:'nod', shot:'medium', reaction:'', pause:.65, direction,
    }))
    await page.fill('#reply',JSON.stringify({sceneId:scene.id,lines}))
    await page.click('#accept-reply')
  }
  await act('author')
  await page.click('#direct')
  await page.waitForSelector('#direct-current[aria-pressed=true]')
  await page.click('#direct-all')
  await page.waitForSelector('#direct-all[aria-pressed=true]')
  await shot('direct-all')
  await page.click('#manual')
  await submit(first,'等她看表。')
  await page.waitForFunction(()=>document.querySelector('.step-name small')?.textContent.includes('2 / 2'))
  await act('close')
  await page.reload()
  await page.waitForSelector('.line')
  await act('author')
  await page.waitForSelector('#resume-draft')
  await shot('resume-direct-all')
  await page.click('#resume-draft')
  await page.click('#resume-manual')
  await submit(second,'确认车身上的字。')
  await page.waitForSelector('#apply-draft')
  assert.deepEqual(await page.locator('.script-review h4').allTextContents(),[first.title,second.title])
  await shot('review-direct-all')
  assert.deepEqual(await read(),before)
  await page.click('#apply-draft')
  await page.waitForSelector('dialog',{state:'hidden'})
  const after = await read()
  assert.notEqual(after.revision,before.revision)
  assert.deepEqual(after.scenes[0].lines[0],first.lines[0])
  assert.ok(after.scenes[0].lines.slice(1).every(l=>l.direction==='等她看表。'))
  assert.ok(after.scenes[1].lines.every(l=>l.direction==='确认车身上的字。'))
  assert.equal(requests.filter(r=>r.confirm).length,0)
  assert.equal(requests.filter(r=>r.apply).length,1)
  await act('author')
  await page.waitForSelector('#author-mode')
  assert.equal(await page.isVisible('#resume-draft'),false)
  assert.deepEqual(errors,[])
})
