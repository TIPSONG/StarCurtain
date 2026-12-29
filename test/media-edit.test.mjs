import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,rename} from 'node:fs/promises'
import {join} from 'node:path'
import {studio} from './helpers/studio.mjs'

const options={skip:!process.env.STORYSTUDIO_UI_TEST&&'enable Playwright editor tests',timeout:60000}
const saved=page=>page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
async function pick(page,selector,file){
  const chosen=page.waitForEvent('filechooser')
  await page.click(selector)
  await (await chosen).setFiles(file)
}

// Hold the first response while later choices are allowed to finish.
async function delayed(page,selector,file,whilePending){
  const pattern='**/api/upload?kind=*'
  const gate=Promise.withResolvers()
  await page.route(pattern,async route=>{await gate.promise;await route.continue()},{times:1})
  const request=page.waitForRequest(pattern)
  try{
    await pick(page,selector,file)
    await request
    await whilePending()
  }finally{gate.resolve()}
  const response=await (await request).response()
  await response.finished()
}

test('missing voice files can be replaced one by one without losing other unsaved edits',options,async t=>{
  const {api,open,dir,errors}=await studio(t,{service:'voice'})
  const p=await api('projects/example')
  const clip=await api('voice',{profile_id:'p1',emotion:'平静',text:'你在这里吗？'})
  const media=join(dir,'data','media')
  for(const [i,name] of ['first.wav','second.wav'].entries()){
    await copyFile(join(media,clip.name),join(media,name))
    Object.assign(p.scenes[0].lines[i],{audio:name,audioDuration:clip.audioDuration})
  }
  const original=await api('projects',p)
  for(const name of ['first.wav','second.wav'])await rename(join(media,name),join(dir,name))
  const page=await open()
  await page.click('.line[data-idx="2"]')
  await page.fill('[data-field=text]','我在这里。')
  await page.keyboard.press('Control+s')
  const missing=file=>page.waitForFunction(name=>document.querySelector('#save-message').textContent.includes(name),file)
  await missing('first.wav')
  await page.click('.line[data-idx="0"]')
  await pick(page,'[data-act=audio]',join(dir,'first.wav'))
  await missing('second.wav')
  assert.deepEqual(await api('projects/example'),original)
  await page.click('[data-act=next]')
  await pick(page,'[data-act=audio]',join(dir,'second.wav'))
  await saved(page)
  const [first,second,third]=(await api('projects/example')).scenes[0].lines
  assert.equal(first.audio,clip.name)
  assert.equal(second.audio,clip.name)
  assert.equal(third.text,'我在这里。')
  assert.ok(await page.isHidden('#save-banner'))
  await delayed(page,'[data-act=audio]',join(dir,'first.wav'),()=>page.click('[data-act=next]'))
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('台词已改变'))
  assert.equal(await page.locator('[data-act=removeAudio]').count(),0)
  assert.deepEqual(errors,[])
})

async function png(page,width){
  const encoded=await page.evaluate(w=>{
    const canvas=document.createElement('canvas')
    canvas.width=w
    canvas.height=4
    return canvas.toDataURL().split(',')[1]
  },width)
  return {name:'image.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')}
}
test('a late sprite upload cannot replace a newer choice or write into another dialog',options,async t=>{
  const {api,open,errors}=await studio(t)
  const page=await open()
  const old=await png(page,2),next=await png(page,4)
  const slot='[data-act=sprite][data-value=neutral]',save='[data-act=saveActor]'
  await page.click('[data-act=actors]')
  await page.click('.person')
  let expected
  await delayed(page,slot,old,async()=>{
    assert.ok(await page.isDisabled(save))
    await pick(page,slot,next)
    await page.waitForSelector(slot+' img')
    expected=(await page.getAttribute(slot+' img','src')).split('/').at(-1)
    assert.ok(await page.isEnabled(save))
    await page.click(save)
    await saved(page)
    await page.click('#projects')
  })
  assert.equal(await page.innerText('#dialog-title'),'工程管理')
  assert.equal(await page.textContent('#toast'),'')
  await page.click('dialog [data-act=close]')
  await page.click('.person')
  assert.equal(await page.getAttribute(slot+' img','src'),'/media/'+expected)
  assert.equal((await api('projects/example')).actors[0].sprites.neutral,expected)
  await delayed(page,slot,old,async()=>{
    await page.click('[data-act=clearSprite]')
    assert.ok(await page.isEnabled(save))
  })
  await page.click(save)
  await saved(page)
  assert.deepEqual((await api('projects/example')).actors[0].sprites,{})
  assert.deepEqual(errors,[])
})
test('a background selection supersedes pending uploads and failed uploads release save',options,async t=>{
  const {api,open,errors}=await studio(t)
  const page=await open()
  const upload='[data-act=uploadBg]',save='[data-act=saveScene]',image=await png(page,8)
  await page.click('.monitor-bar [data-act=scene]')
  await page.route('**/api/upload?kind=image',route=>route.fulfill({status:400,json:{error:'模拟上传失败'}}),{times:1})
  await pick(page,upload,image)
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('模拟上传失败'))
  assert.ok(await page.isEnabled(save))
  await delayed(page,upload,image,async()=>{
    assert.ok(await page.isDisabled(save))
    await page.click('[data-act=bg][data-value=""]')
    assert.ok(await page.isEnabled(save))
  })
  await page.click(save)
  await saved(page)
  const scene=(await api('projects/example')).scenes[0]
  assert.equal(scene.bg,'')
  assert.equal(scene.backdrop,'')
  assert.deepEqual(errors,[])
})
