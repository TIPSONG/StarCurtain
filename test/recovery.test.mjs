import test from 'node:test'
import assert from 'node:assert/strict'
import {rename} from 'node:fs/promises'
import {join} from 'node:path'
import {studio} from './helpers/studio.mjs'
import {mergeEdits} from '../public/recovery.mjs'
import {parseScript} from '../public/director.mjs'

const options={skip:!process.env.STORYSTUDIO_UI_TEST&&'enable Playwright editor tests',timeout:60000}
const text='[data-field=text]'
const waitSaved=page=>page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
const drafts=page=>page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('star-recovery:')).length)
const lines=p=>p.scenes[0].lines

test('a three-way merge preserves the latest revision and treats a performance as one unit',()=>{
  const base={id:'p',title:'日落',revision:'zero',...parseScript('你：几点了？\n小满：八点。\n你：该出发了。')}
  const local=structuredClone(base)
  const remote={...structuredClone(base),revision:'one',title:'傍晚'}
  lines(local)[0].text='八点了吗？'
  lines(remote)[1].audio='spoken.wav'
  const {project:output}=mergeEdits(base,local,remote)
  assert.equal(output.revision,'one')
  assert.equal(output.title,'傍晚')
  assert.equal(lines(output)[0].text,'八点了吗？')
  assert.equal(lines(output)[1].audio,'spoken.wav')
  assert.equal(lines(base)[0].text,'几点了？')
  assert.ok(mergeEdits(base,local,{...local,revision:'remote'}).unchanged)
  for(const [change,pattern] of [
    [p=>{lines(p)[0].audio='another.wav'},/第 1 句/],
    [p=>{lines(p)[0].locked=true},/第 1 句/],
    [p=>lines(p).reverse(),/顺序/],
    [p=>p.scenes.pop(),/场次/],
    [p=>{p.actors[0].name='角色'},/角色/],
  ]){
    const p=structuredClone(remote)
    change(p)
    const result=mergeEdits(base,local,p)
    assert.equal(result.project,undefined)
    assert.match(result.reason,pattern)
  }
  // If the only change was an acknowledged revision bump, a structural
  // local edit can be replayed without inventing a new ordering.
  lines(local).reverse()
  assert.equal(lines(mergeEdits(base,local,{...base,revision:'new'}).project)[0].id,lines(local)[0].id)
})

test('two windows can explicitly merge different cues and late writes never overwrite a third edit',options,async t=>{
  const {open,api,errors}=await studio(t)
  const first=await open(),second=await open()
  await first.fill(text,'另一窗口修改了旁白。')
  await first.keyboard.press('Control+s')
  await waitSaved(first)
  await second.click('[data-act=next]')
  await second.fill(text,'我在这里等你。')
  await second.keyboard.press('Control+s')
  await second.waitForSelector('#save-banner')
  assert.equal(await second.isVisible('#save-retry'),false)
  assert.equal(await drafts(second),1)
  await second.click('#save-review')
  await second.waitForSelector('#recovery-merge')
  assert.match(await second.textContent('#recovery-diff'),/另一窗口修改了旁白/)
  assert.match(await second.textContent('#recovery-diff'),/我在这里等你/)
  const newer=await api('projects/example')
  newer.title='临时决定的名字'
  const third=await api('projects',newer)
  await second.click('#recovery-merge')
  await second.waitForSelector('#recovery-error:not(:empty)')
  assert.deepEqual(await api('projects/example'),third)
  await second.click('dialog [data-act=close]')
  await second.keyboard.press('Control+s')
  await second.click('#recovery-merge')
  await second.waitForSelector('dialog',{state:'hidden'})
  const final=await api('projects/example')
  assert.equal(final.title,newer.title)
  assert.equal(lines(final)[0].text,'另一窗口修改了旁白。')
  assert.equal(lines(final)[1].text,'我在这里等你。')
  assert.equal(await second.inputValue(text),lines(final)[1].text)
  assert.equal(await drafts(second),0)
  assert.ok(await second.isDisabled('#undo'))
  assert.deepEqual(errors,[])
})

test('a conflicting cue survives reload and dismissal, and recovers to a separate project',options,async t=>{
  const {open,api,errors}=await studio(t)
  const page=await open()
  const remote=await api('projects/example')
  lines(remote)[0].text='另一份台词。'
  const saved=await api('projects',remote)
  await page.fill(text,'本地的最后一次修改。')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#save-banner')
  await page.click('#save-review')
  await page.waitForFunction(()=>document.querySelector('#recovery-detail').textContent.includes('第 1 句'))
  assert.ok(await page.isHidden('#recovery-merge'))
  const download=page.waitForEvent('download')
  await page.click('#recovery-download')
  const parts=[]
  for await(const chunk of await (await download).createReadStream())parts.push(chunk)
  assert.equal(lines(JSON.parse(Buffer.concat(parts)))[0].text,'本地的最后一次修改。')
  await page.click('dialog [data-act=close]')
  page.on('dialog',d=>d.accept())
  await page.reload()
  await page.waitForSelector('#recover-work')
  assert.equal(await page.inputValue(text),'另一份台词。')
  await page.click('dialog [data-act=close]')
  await page.click('[data-act=next]')
  await page.fill(text,'先在磁盘版本上改第二句。')
  await page.keyboard.press('Control+s')
  await waitSaved(page)
  assert.equal(await drafts(page),1)
  await page.click('#projects')
  await page.click('[data-draft]')
  await page.click('#recovery-copy')
  await page.waitForSelector('dialog',{state:'hidden'})
  const projects=await api('projects')
  assert.equal(projects.length,2)
  const copy=await api('projects/'+projects.find(it=>it.id!==saved.id).id)
  assert.equal(lines(copy)[0].text,'本地的最后一次修改。')
  const latest=await api('projects/example')
  assert.equal(lines(latest)[0].text,'另一份台词。')
  assert.equal(lines(latest)[1].text,'先在磁盘版本上改第二句。')
  assert.equal(await drafts(page),0)
  assert.deepEqual(errors,[])
})

test('an interrupted save retries only the newest changes, including undo during a slow response',options,async t=>{
  const {open,api,errors}=await studio(t)
  const page=await open()
  let offline=true,held,release
  const waiting=new Promise(resolve=>{held=resolve})
  const allow=new Promise(resolve=>{release=resolve})
  let writes=0
  await page.route('**/api/projects',async route=>{
    if(route.request().method()!=='POST')return route.continue()
    if(offline)return route.abort()
    if(++writes===1){
      const response=await route.fetch()
      held()
      await allow
      return route.fulfill({response})
    }
    return route.continue()
  })
  await page.fill(text,'准备保存。')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#save-retry')
  assert.equal(await drafts(page),1)
  offline=false
  await page.click('#save-retry')
  await waiting
  try{
    await page.fill(text,'中间的修改。')
    await page.click('#undo')
    assert.equal(await page.inputValue(text),'准备保存。')
    await page.fill(text,'最后一次修改。')
    await page.keyboard.press('Control+s')
  }finally{release()}
  await waitSaved(page)
  assert.equal(writes,2)
  assert.equal(lines(await api('projects/example'))[0].text,'最后一次修改。')
  assert.equal(await drafts(page),0)
  assert.deepEqual(errors,[])
})

test('save a copy does not retry a failed write to the source, and a moved project cannot strand a draft',options,async t=>{
  const {open,api,errors,dir}=await studio(t)
  const original=await api('projects/example')
  const page=await open()
  async function failSave(value){
    await page.route('**/api/projects',route=>route.abort(),{times:1})
    await page.fill(text,value)
    await page.keyboard.press('Control+s')
    await page.waitForSelector('#save-retry')
  }
  await failSave('第一次写入失败。')
  await page.evaluate(()=>{
    const text=document.querySelector('[data-field=text]')
    text.value='我想留在副本里的台词。'
    text.dispatchEvent(new Event('input',{bubbles:true}))
    document.querySelector('#save-review').click()
  })
  await page.click('dialog [data-act=close]')
  assert.equal(await page.textContent('#status'),'保存失败')
  assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem(
    Object.keys(sessionStorage).find(k=>k.startsWith('star-recovery:'))
  )).project.scenes[0].lines[0].text),'我想留在副本里的台词。')
  await page.click('#projects')
  await page.click('[data-act=fork]')
  await page.waitForSelector('dialog',{state:'hidden'})
  assert.deepEqual(await api('projects/example'),original)
  const copy=(await api('projects')).find(item=>item.id!=='example')
  assert.equal(lines(await api('projects/'+copy.id))[0].text,'我想留在副本里的台词。')
  await failSave('被移走的工程。')
  for(const id of ['example',copy.id])await rename(join(dir,'data','projects',id+'.json'),join(dir,id+'.bak'))
  page.on('dialog',d=>d.accept())
  await page.reload()
  await page.waitForSelector('#recover-work')
  await page.click('#recovery-copy')
  await page.waitForSelector('dialog',{state:'hidden'})
  assert.equal(await page.inputValue(text),'被移走的工程。')
  assert.equal(await drafts(page),0)
  assert.deepEqual(errors,[])
})

test('a delayed open response cannot dismiss a different dialog or its unsaved text',options,async t=>{
  const {open,api,errors}=await studio(t)
  const original=await api('projects/example')
  await api('projects',{...original,title:'第二个工程',id:'another',revision:undefined})
  const page=await open()
  let release
  const held=new Promise(resolve=>{release=resolve})
  await page.route('**/api/projects/another',async route=>{await held;await route.continue()})
  await page.click('#projects')
  const requested=page.waitForRequest('**/api/projects/another')
  await page.click('[data-act=open][data-value=another]')
  await requested
  try{
    await page.click('dialog [data-act=close]')
    await page.click('[data-act=import]')
    await page.fill('#scriptText','你：这是我刚写的台词。')
  }finally{release()}
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('保留本页'))
  assert.ok(await page.isVisible('#scriptText'))
  assert.equal(await page.inputValue('#scriptText'),'你：这是我刚写的台词。')
  assert.equal(await page.textContent('#title'),original.title)
  assert.deepEqual(errors,[])
})

test('an intentional re-import of the same take stays bound after a text edit and a failed save',options,async t=>{
  const {open,dir,api,errors}=await studio(t,{service:'voice'})
  const p=await api('projects/example')
  const take=await api('voice',{profile_id:'p1',emotion:'平静',text:lines(p)[0].text})
  Object.assign(lines(p)[0],{audio:take.name,audioDuration:take.audioDuration})
  await api('projects',p)
  const page=await open()
  await page.route('**/api/projects',route=>route.abort(),{times:1})
  await page.fill(text,'一份新字幕。')
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#save-retry')
  assert.equal(await page.isVisible('[data-act=removeAudio]'),false)
  const chosen=page.waitForEvent('filechooser')
  await page.click('[data-act=audio]')
  await (await chosen).setFiles(join(dir,'data','media',take.name))
  await page.waitForSelector('[data-act=removeAudio]')
  await waitSaved(page)
  assert.equal(lines(await api('projects/example'))[0].audio,take.name)
  await page.reload()
  await page.waitForSelector('[data-act=removeAudio]')
  assert.equal(await page.inputValue(text),'一份新字幕。')
  assert.deepEqual(errors,[])
})

test('native JSON backups restore as new projects and missing media never overwrite originals',options,async t=>{
  const {open,api,errors}=await studio(t)
  const p=await api('projects/example')
  const source=await api('projects',{...p,title:'备份 <test>',memories:['示例记忆']})
  const page=await open()
  await page.click('#projects')
  await page.click('#project-backups summary')
  const download=page.waitForEvent('download')
  await page.click('#project-download')
  const parts=[]
  for await(const chunk of await (await download).createReadStream())parts.push(chunk)
  const buffer=Buffer.concat(parts)
  assert.deepEqual(JSON.parse(buffer),source)
  async function restore(buffer){
    const chosen=page.waitForEvent('filechooser')
    await page.click('#project-restore')
    await (await chosen).setFiles({name:'backup.json',mimeType:'application/json',buffer})
    await page.waitForSelector('#restore-project')
    assert.equal(await page.textContent('dialog b'),source.title)
    await page.click('#restore-project')
  }
  const damaged=structuredClone(source)
  lines(damaged)[0].audio='missing.wav'
  await restore(Buffer.from(JSON.stringify(damaged)))
  await page.waitForSelector('#restore-error:not(:empty)')
  assert.match(await page.textContent('#restore-error'),/missing.wav/)
  assert.equal((await api('projects')).length,1)
  await page.click('dialog [data-act=close]')
  await page.click('#projects')
  await page.click('#project-backups summary')
  await restore(buffer)
  await page.waitForSelector('dialog',{state:'hidden'})
  const projects=await api('projects')
  assert.equal(projects.length,2)
  const restored=await api('projects/'+projects.find(p=>p.id!==source.id).id)
  assert.notEqual(restored.revision,source.revision)
  assert.deepEqual(restored.memories,source.memories)
  assert.deepEqual(restored.scenes,source.scenes)
  assert.deepEqual(await api('projects/example'),source)
  assert.deepEqual(errors,[])
})
