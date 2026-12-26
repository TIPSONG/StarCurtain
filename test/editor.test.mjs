import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseScript } from '../public/director.mjs'
import { indexAt, visibleListeners } from '../public/shared.mjs'
import { prepareStage } from '../public/stage.mjs'

test('stage keeps the closest illustrated speakers in cast order and resets expressions on scene changes', () => {
  const p = parseScript('# 一\n旁白：开场。\n你：到了。\n甲（开心）：真的？\n你：嗯。\n你：在这里。\n乙：你好。\n丙：谢谢。\n甲：再见。\n# 二\n你：怎么了？\n甲：没事。')
  const [you,a,b,c] = p.actors
  for (const actor of [a,b,c]) actor.sprites = {neutral:actor.name+'.png',happy:'happy.png',surprised:'oh.png'}
  p.actors = [you,c,a,b]
  for (const line of p.scenes.flatMap(s=>s.lines)) line.reaction = ''
  const lines = p.scenes[0].lines
  lines[3].reaction = 'surprised'
  lines[3].shot = lines[5].shot = 'close'
  const tl = prepareStage(p)
  assert.deepEqual(tl.entries.map(e=>e.portraits.map(p=>p.actor.name).join('')),
    ['甲乙','甲乙','甲乙','甲乙','甲乙','甲乙','丙乙','丙甲','甲','甲'])
  assert.equal(tl.entries[3].portraits[0].file,'oh.png')
  assert.equal(tl.entries[4].portraits[0].file,'happy.png')
  assert.equal(tl.entries[8].portraits[0].file,'甲.png')
  assert.deepEqual(visibleListeners(tl.entries[3]),[a,b])
  assert.deepEqual(visibleListeners(tl.entries[5]),[])
  assert.deepEqual(visibleListeners(tl.entries[8]),[a])
  assert.deepEqual(visibleListeners(tl.entries[9]),[])
  for (const [i,e] of tl.entries.entries()) {
    assert.equal(indexAt(tl,e.start),i)
    assert.equal(indexAt(tl,e.end-.001),i)
  }
  assert.equal(indexAt(tl,tl.duration),tl.entries.length-1)
  assert.equal(indexAt({entries:[]},0),-1)
})

test('long scenes do not scan the dialogue again for each shot', () => {
  let reads = 0
  const p = parseScript('甲：一\n乙：二\n丙：三')
  for (const actor of p.actors) actor.sprites.neutral='actor.png'
  const scene = p.scenes[0]
  scene.lines = Array.from({length:1200},(_,i)=>{
    const line = scene.lines[i%3]
    return {...line,id:'l'+i,get speaker(){reads++;return line.speaker}}
  })
  assert.equal(prepareStage(p).entries.length,1200)
  assert.ok(reads < 10*scene.lines.length)
})

test('editor handles missing storage, in-place subtitle edits, audio undo and assistant refresh', {
  skip: !process.env.STORYSTUDIO_UI_TEST && 'enable Playwright editor tests',
  timeout: 45000,
}, async t => {
  const require = createRequire(import.meta.url)
  const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright')
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  t.after(()=>browser.close())
  const page = await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  let version = 1
  let project = {id:'p',revision:'r1',title:'临时样稿',
    ...parseScript('# 站台\n你：走吧。\n小林：好。\n# 车上\n小林：到了吗？\n你：还没。')}
  project.actors[1].sprites.neutral='figure.png'
  Object.assign(project.scenes[0].lines[0],{audio:'old.wav',audioDuration:1,locked:true})
  // Keep the server side in memory. No real workbench or voice service is used.
  let hold
  await page.route('**/*',async route=>{
    const request=route.request()
    const {pathname}=new URL(request.url())
    if (pathname==='/api/projects/p') {
      const snapshot=structuredClone(project)
      if (hold) {
        hold.started.resolve()
        await hold.resume.promise
      }
      return route.fulfill({json:snapshot})
    }
    if (pathname==='/api/projects') {
      if (request.method()==='GET') return route.fulfill({json:[{id:project.id}]})
      project={...request.postDataJSON(),revision:'r'+(++version)}
      return route.fulfill({json:project})
    }
    if (pathname==='/api/jobs/current') return route.fulfill({body:'null',contentType:'application/json'})
    if (pathname==='/api/author') return route.fulfill({json:{configured:false}})
    if (pathname==='/media/figure.png') return route.fulfill({path:join(import.meta.dirname,'../docs/preview.png')})
    const name=pathname==='/'?'index.html':pathname.slice(1)
    if (!/^[\w.-]+\.(mjs|html|css|svg)$/.test(name)) return route.fulfill({status:404})
    return route.fulfill({path:join(import.meta.dirname,'../public',name),
      ...(name.endsWith('.mjs')?{contentType:'text/javascript'}:{})})
  })
  await page.addInitScript(()=>{
    const key=location.search.slice(1)
    const original=Storage.prototype[key]
    Storage.prototype[key]=function(name,...args) {
      if (name==='star-project') throw new DOMException('Storage disabled','SecurityError')
      return original.call(this,name,...args)
    }
  })
  const saved=()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
  for (const key of ['getItem','setItem']) {
    await page.goto('http://127.0.0.1/?'+key)
    await page.waitForSelector('.line')
    assert.equal(await page.innerText('#title'),project.title)
  }

  const text=page.locator('[data-field=text]')
  const reaction=page.locator('[data-field=reaction]')
  assert.ok(await reaction.isVisible())
  await reaction.selectOption('surprised')
  await page.evaluate(()=>{window.neighbors=[document.querySelectorAll('.line')[1],document.querySelectorAll('.clip')[1]]})
  await text.fill('<新台词>')
  await text.press('End')
  await text.press('!')
  assert.equal(await page.textContent('.line.active .copy'),'<新台词>!')
  assert.equal(await page.getAttribute('.clip.on','title'),'<新台词>!')
  assert.equal(await page.textContent('.clip.on .audio'),'')
  assert.equal(await page.locator('.line.active .who svg').count(),0)
  assert.ok(await page.evaluate(()=>window.neighbors.every(e=>e.isConnected)))
  await saved()
  const line=()=>project.scenes[0].lines[0]
  assert.equal(line().audio,'')
  assert.equal(line().locked,true)
  assert.equal(line().reaction,'surprised')
  await page.click('#undo')
  await saved()
  assert.equal(line().text,'走吧。')
  assert.equal(line().audio,'old.wav')
  await page.click('#redo')
  await saved()
  assert.equal(line().audio,'')
  await page.click('[data-act=next]')
  assert.equal(await reaction.count(),0)
  await page.locator('.line').nth(3).click()
  const selected=project.scenes[1].lines[1]
  // Simulate an assistant save which also moves the selected line.
  selected.text='马上到。'
  project.scenes[1].lines.reverse()
  project.revision='r'+(++version)
  await page.click('[data-act=author]')
  await page.click('#direct')
  await page.click('#direct-lines')
  const task=JSON.parse((await page.inputValue('#assistant-task')).split('\n')[1])
  assert.equal(task.revision,project.revision)
  assert.equal(task.sceneId,project.scenes[1].id)
  assert.deepEqual(task.lineIds,[selected.id])
  await page.click('dialog [data-act=close]')
  assert.equal(await text.inputValue(),selected.text)

  // Even a completed local autosave must win over an earlier in-flight read.
  hold={started:Promise.withResolvers(),resume:Promise.withResolvers()}
  await page.click('[data-act=author]')
  await hold.started.promise
  await text.fill('还有一站。')
  await saved()
  const response=page.waitForResponse(r=>r.url().endsWith('/api/projects/p'))
  hold.resume.resolve()
  await (await response).finished()
  await page.click('[data-act=prev]')
  await page.click('[data-act=next]')
  assert.equal(await text.inputValue(),'还有一站。')
  assert.deepEqual(errors,[])
})
