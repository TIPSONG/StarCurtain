import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile,readdir,rename,writeFile} from 'node:fs/promises'
import {studio} from './helpers/studio.mjs'
import {buildPack,readPack,restoreAssets,matchAssets} from '../public/project-pack.mjs'

const options={skip:!process.env.STORYSTUDIO_UI_TEST&&'enable Playwright editor tests',timeout:60000}
const hooks=()=>({signal:new AbortController().signal,progress(){}})
const sample={id:'old',title:'一场戏',actors:[{sprites:{neutral:'face.png',happy:'face.png'}}],
  scenes:[{bg:'face.png',lines:[{audio:'take.wav'},{audio:'take.wav'}]}]}
const files=[{name:'face.png',size:100},{name:'take.wav',size:200}]
const make=()=>buildPack(sample,files,{...hooks(),read:name=>new Blob([new Uint8Array(name==='face.png'?100:200)])})

test('portable files match every reference and map legacy image and voice names without mutating the source',async()=>{
  const pack=await readPack(await make())
  assert.deepEqual(pack.project,sample)
  assert.equal(pack.assets.size,2)
  assert.throws(()=>matchAssets(pack.assets,files.slice(0,1)),/引用/)
  assert.throws(()=>matchAssets(pack.assets,[files[0],{name:'other.wav'}]),/引用/)
  const writes=[]
  const copy=await restoreAssets(pack,files,{...hooks(),write(name,blob){
    writes.push([name,blob.size])
    return 'new-'+name
  }})
  assert.deepEqual(writes,[['face.png',100],['take.wav',200]])
  assert.equal(copy.actors[0].sprites.happy,'new-face.png')
  assert.equal(copy.scenes[0].bg,'new-face.png')
  assert.equal(copy.scenes[0].lines[1].audio,'new-take.wav')
  assert.deepEqual(pack.project,sample)
})

test('invalid manifests, truncated files and corrupt final recordings fail before the first media write',async()=>{
  const bytes=Buffer.from(await (await make()).arrayBuffer())
  const invalid=async(b,msg)=>assert.rejects(readPack(new Blob([b])),msg)
  await invalid(bytes.subarray(10),/识别/)
  await invalid(bytes.subarray(0,-1),/缺少/)
  await invalid(Buffer.concat([bytes,Buffer.of(1)]),/大小/)
  const flip=Buffer.from(bytes)
  flip[44]^=1
  await invalid(flip,/清单校验/)
  bytes[bytes.length-1]^=1
  const pack=await readPack(new Blob([bytes]))
  let writes=0
  await assert.rejects(restoreAssets(pack,files,{...hooks(),write(){writes++}}),/take.wav/)
  assert.equal(writes,0)
  await assert.rejects(buildPack(sample,[{name:'face.png',size:null}],hooks()),/face.png/)
  await assert.rejects(buildPack(sample,[{name:'big.wav',size:40*1024*1024+1}],hooks()),/40 MB/)
})

test('pack creation and media import support interruption between files',async()=>{
  for(const mode of ['create','import']){
    const controller=new AbortController(),seen=[]
    const config={signal:controller.signal,progress(){controller.abort()},
      read(name){seen.push(name);return new Blob([new Uint8Array(100)])},
      write(name){seen.push(name)}}
    if(mode==='create')await assert.rejects(buildPack(sample,files,config),{name:'AbortError'})
    else await assert.rejects(restoreAssets(await readPack(await make()),files,config),{name:'AbortError'})
    assert.deepEqual(seen,mode==='create'?['face.png']:[])
  }
})

test('media inspection validates the snapshot and reports only its distinct references without saving',async t=>{
  const {api,request,dir}=await studio(t)
  const p=await api('projects/example')
  await writeFile(join(dir,'data/media/one.jpg'),Buffer.alloc(20))
  await writeFile(join(dir,'data/media/unrelated.png'),Buffer.alloc(123))
  p.actors[0].sprites.neutral='one.jpg'
  p.scenes[0].bg='one.jpg'
  p.scenes[0].lines[0].audio='missing.wav'
  assert.deepEqual(await api('projects/media',p),[{name:'one.jpg',size:20},{name:'missing.wav',size:null}])
  p.scenes[0].bg='../unrelated.png'
  assert.equal((await request('projects/media',p)).status,400)
  assert.equal((await api('projects/example')).revision,p.revision)
})

async function showPanel(page){
  await page.click('#projects')
  await page.click('#project-backups summary')
  await page.waitForSelector('#pack-size:not(:empty)')
}
async function choose(page,buffer,name='星幕-备份.starpack'){
  const pick=page.waitForEvent('filechooser')
  await page.click('#project-restore')
  await (await pick).setFiles({name,mimeType:'application/octet-stream',buffer})
  await page.waitForSelector('#restore-project')
}

test('browser moves a project between two clean installs with images, voice and memories, preserving the original',options,async t=>{
  const source=await studio(t,{service:'voice'}),target=await studio(t)
  const clip=await source.api('voice',{profile_id:'p1',emotion:'平静',text:'可以出发了。'})
  const p=await source.api('projects/example')
  const page=await source.open()
  const image=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=8
    const blob=await new Promise(resolve=>canvas.toBlob(resolve))
    const res=await fetch('/api/upload?kind=image',{method:'POST',body:blob})
    return (await res.json()).name
  })
  p.actors[0].sprites.neutral=image
  p.scenes[0].bg=image
  Object.assign(p.scenes[0].lines[0],{audio:clip.name,audioDuration:clip.audioDuration})
  p.memories=['最后一班车回来了。']
  const saved=await source.api('projects',p)
  await writeFile(join(source.dir,'data/media/unused.jpg'),'This file must stay private.')
  await page.reload()
  await page.waitForSelector('#count:not(:empty)')
  await showPanel(page)
  assert.match(await page.textContent('#pack-size'),/1 张图片 · 1 段录音/)
  const pending=page.waitForEvent('download')
  await page.click('#project-pack')
  const download=await pending
  assert.match(download.suggestedFilename(),/第七次日落\.starpack$/)
  const bytes=await readFile(await download.path())
  assert.equal(bytes.includes('unused.jpg'),false)
  assert.equal(bytes.includes('must stay private'),false)
  const fresh=await target.open('example',{width:320,height:568})
  const original=await target.api('projects/example')
  await showPanel(fresh)
  assert.ok(await fresh.locator('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  const bad=Buffer.from(bytes)
  bad[bad.length-1]^=1
  await choose(fresh,bad)
  await fresh.click('#restore-project')
  await fresh.waitForSelector('#restore-error:not(:empty)')
  assert.match(await fresh.textContent('#restore-error'),/校验失败/)
  assert.equal((await target.api('projects')).length,1)
  assert.deepEqual(await readdir(join(target.dir,'data/media')),[])
  await fresh.click('[data-act=close]')
  for(let i=0;i<2;i++){
    await showPanel(fresh)
    await choose(fresh,bytes,i===0?'renamed-file':undefined)
    assert.ok(await fresh.locator('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    assert.match(await fresh.textContent('dialog'),/1 条剧情记忆/)
    await fresh.click('#restore-project')
    await fresh.waitForSelector('dialog',{state:'hidden'})
    const projects=await target.api('projects')
    assert.equal(projects.length,i+2)
    const copy=await target.api('projects/'+projects[0].id)
    assert.notEqual(copy.id,original.id)
    assert.notEqual(copy.revision,saved.revision)
    for(const key of ['actors','scenes','memories'])assert.deepEqual(copy[key],saved[key])
  }
  const media=await readdir(join(target.dir,'data/media'))
  assert.deepEqual(media.sort(),[clip.name,image].sort())
  for(const name of media){
    const load=s=>readFile(join(s.dir,'data/media',name))
    assert.deepEqual(await load(source),await load(target))
  }
  assert.deepEqual(await target.api('projects/example'),original)
  assert.deepEqual(await source.api('projects/example'),saved)
  assert.deepEqual([...source.errors,...target.errors],[])
})

test('missing media opens the right cue and retains the JSON fallback',options,async t=>{
  const {open,api,dir,errors}=await studio(t,{service:'voice'})
  const p=await api('projects/example')
  const clip=await api('voice',{profile_id:'p1',emotion:'平静',text:'看看那边。'})
  p.scenes[1].lines[1].audio=clip.name
  await api('projects',p)
  await rename(join(dir,'data/media',clip.name),join(dir,'moved.wav'))
  const page=await open()
  await showPanel(page)
  await page.waitForSelector('#pack-issues button')
  assert.equal(await page.isEnabled('#project-download'),true)
  assert.equal(await page.isDisabled('#project-pack'),true)
  assert.equal(await page.isVisible('#pack-recheck'),true)
  assert.match(await page.textContent('#pack-issues button'),/第 6 句/)
  await page.click('#pack-issues button')
  assert.equal(await page.textContent('#line-number'),'#6')
  assert.equal(await page.isVisible('[data-act=audio]'),true)
  await showPanel(page)
  await rename(join(dir,'moved.wav'),join(dir,'data/media',clip.name))
  await page.click('#pack-recheck')
  await page.waitForSelector('#pack-issues:empty',{state:'attached'})
  assert.equal(await page.isEnabled('#project-pack'),true)
  assert.deepEqual(errors,[])
})

test('restoring from a pack repairs missing local media before saving a pending edit to the original',options,async t=>{
  const {api,open,dir,errors}=await studio(t,{service:'voice'})
  const p=await api('projects/example')
  const clip=await api('voice',{profile_id:'p1',emotion:'平静',text:'车来了。'})
  Object.assign(p.scenes[0].lines[1],{audio:clip.name,audioDuration:clip.audioDuration})
  await api('projects',p)
  const page=await open()
  await showPanel(page)
  const download=page.waitForEvent('download')
  await page.click('#project-pack')
  const file=await readFile(await (await download).path())
  await page.click('[data-act=close]')
  await rename(join(dir,'data/media',clip.name),join(dir,'moved.wav'))
  const edit='站台上还剩一把伞。'
  await page.fill('[data-field=text]',edit)
  await page.keyboard.press('Control+s')
  await page.waitForSelector('#save-retry')
  await showPanel(page)
  await choose(page,file)
  await page.click('#restore-project')
  await page.waitForSelector('dialog',{state:'hidden'})
  assert.equal(await page.inputValue('[data-field=text]'),p.scenes[0].lines[0].text)
  assert.equal((await api('projects/example')).scenes[0].lines[0].text,edit)
  assert.equal((await api('projects')).length,2)
  assert.deepEqual(await readFile(join(dir,'data/media',clip.name)),await readFile(join(dir,'moved.wav')))
  assert.deepEqual(errors,[])
})
