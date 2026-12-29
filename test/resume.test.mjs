import test from 'node:test'
import assert from 'node:assert/strict'
import {editingPosition} from '../public/resume.mjs'
import {studio} from './helpers/studio.mjs'

const options={skip:!process.env.STORYSTUDIO_UI_TEST&&'enable Playwright editor tests',timeout:60000}

test('a place is local, coalesces rapid movement, and never overrides explicit recovery',()=>{
  const storage=()=>{
    const values=new Map()
    return {values,writes:0,getItem:key=>values.get(key),setItem(key,data){this.writes++;values.set(key,data)}}
  }
  const browser={localStorage:storage(),sessionStorage:storage()}
  const lines=[{id:'a',text:'只存在工程里的台词'},{id:'b',text:'另一句'}]
  const p={id:'one',updated:'first',scenes:[{lines}]}
  const position=editingPosition(browser)
  for(let i=0;i<200;i++)position.note(p,{line:lines[i%2]},i%2)
  assert.equal(browser.localStorage.writes,0)
  position.flush()
  position.note(p,{line:lines[1]},1)
  position.flush()
  for(const store of Object.values(browser)){
    assert.equal(store.writes,1)
    assert.doesNotMatch([...store.values.values()][0],/台词|另一句/)
  }
  assert.equal(editingPosition(browser).open(p,0),0)
  assert.equal(editingPosition(browser).open(p),1)
  assert.equal(editingPosition(browser).open({...p,id:'two'}),0)
  assert.equal(editingPosition(browser).hints([{...p,updated:'changed',lines:2}]).size,0)
  // Malformed and blocked storage must leave the editor usable.
  for(const store of Object.values(browser)){
    for(const key of store.values.keys())store.values.set(key,'{')
  }
  assert.equal(editingPosition(browser).open(p),0)
  const blocked=editingPosition({get localStorage(){throw Error()},get sessionStorage(){throw Error()}})
  assert.equal(blocked.open(p),0)
  blocked.note(p,{line:lines[1]},1)
  blocked.flush()
  assert.equal(blocked.hints([{...p,lines:2}]).size,0)
})

test('each project reopens on the same cue after a reorder and safely resets on removal',options,async t=>{
  const {api,open,errors}=await studio(t)
  const source=await api('projects/example')
  const novel=await api('projects',{...source,id:'novel',title:'长剧本',revision:undefined,
    scenes:[{...source.scenes[0],lines:Array.from({length:5000},(_,i)=>({
      ...source.scenes[0].lines[0],id:'line-'+i,text:'第 '+(i+1)+' 句'
    }))}]})
  // Matching line IDs in a different project must not reuse this position.
  await api('projects',{...novel,id:'copy',title:'另一份',revision:undefined})
  const page=await open('novel')
  const check=async (n,title)=>{
    await page.waitForFunction(([n,title])=>document.querySelector('#title').textContent===title&&
      document.querySelector('#line-number').textContent==='#'+n,[n,title])
    assert.equal(await page.getAttribute('.clip.on','data-idx'),String(n-1))
    assert.equal(await page.getAttribute('.line.active','data-idx'),String(n-1))
  }
  await page.press('#timeline','End')
  await page.reload()
  await check(5000,novel.title)
  await page.click('#projects')
  assert.match(await page.textContent('.files [data-value=novel]'),/上次 #5000/)
  await page.setViewportSize({width:320,height:568})
  assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1))
  await page.fill('#project-search','上次')
  assert.equal(await page.locator('.files button').count(),0)
  await page.fill('#project-search','另一份')
  await page.press('#project-search','Enter')
  await page.setViewportSize({width:1440,height:900})
  await check(1,'另一份')
  const lines=novel.scenes[0].lines
  lines.splice(9,0,lines.pop())
  const saved=await api('projects',novel)
  await page.click('#projects')
  assert.doesNotMatch(await page.textContent('.files [data-value=novel]'),/上次/)
  await page.click('.files [data-value=novel]')
  await check(10,novel.title)
  assert.equal(await page.inputValue('[data-field=text]'),'第 5000 句')
  saved.scenes[0].lines.splice(9,1)
  await api('projects',saved)
  await page.reload()
  await check(1,novel.title)
  assert.deepEqual(await api('projects/example'),source)
  assert.deepEqual(errors,[])
})

test('reloading a tab keeps its own project and cue when a second tab has switched',options,async t=>{
  const {api,open,origin,errors}=await studio(t)
  const original=await api('projects/example')
  await api('projects',{...original,id:'second',title:'另一个工程',revision:undefined})
  const page=await open()
  await page.click('.line[data-idx="4"]')
  await page.click('#projects')
  await page.click('dialog [data-act=close]')
  const opened=page.context().waitForEvent('page')
  await page.evaluate(url=>{window.open(url,'_blank','noopener')},origin)
  const other=await opened
  other.on('pageerror',e=>errors.push(e.message))
  other.setDefaultTimeout(10000)
  await other.waitForSelector('.line.active[data-idx="4"]')
  await other.click('.line[data-idx="2"]')
  await other.click('#projects')
  await other.click('.files [data-value=second]')
  await other.waitForFunction(()=>document.querySelector('#title').textContent==='另一个工程')
  await page.reload()
  await page.waitForSelector('.line.active[data-idx="4"]')
  assert.equal(await page.textContent('#title'),original.title)
  assert.equal(await page.textContent('#sceneName'),original.scenes[1].title)
  assert.deepEqual(await api('projects/example'),original)
  assert.deepEqual(errors,[])
})
