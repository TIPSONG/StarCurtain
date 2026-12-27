import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseScript, lineSeconds } from '../public/director.mjs'

// Each import gets its own data directory and summary cache.
async function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(),'starcurtain-store-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  fs.mkdirSync(join(dir,'public'))
  for (const name of ['project.mjs','example.txt','public/director.mjs','public/shared.mjs']) {
    fs.copyFileSync(join(import.meta.dirname,'..',name),join(dir,name))
  }
  const api = await import(pathToFileURL(join(dir,'project.mjs')))
  const file = id=>join(api.projects,id+'.json')
  fs.mkdirSync(api.projects,{recursive:true})
  const media = name=>join(api.mediaDir,name)
  return {...api,file,media}
}
const script = id=>({id,title:'车站',...parseScript('# 站台\n你：今天几点走？\n小满：等风停。')})
const conflict = {code:'REVISION_CONFLICT',status:409}

function intercept(t,method,stub,run) {
  const mock = t.mock.method(fs,method,stub)
  syncBuiltinESMExports()
  try { run() }
  finally { mock.mock.restore(); syncBuiltinESMExports() }
}

test('listing only reopens changed projects and observes independent edits, replacements and removal',async t=>{
  const {init,saveProject,listProjects,file}=await fixture(t)
  init()
  const saved=saveProject({...script('one'),memories:['私密记忆']})
  const metadata={id:saved.id,title:saved.title,updated:saved.updated,lines:2}
  const record=()=>listProjects().find(p=>p.id==='one')
  const first=record()
  assert.deepEqual(first,metadata)
  first.title='改写列表结果'
  const read=fs.readFileSync
  const reads=[]
  intercept(t,'readFileSync',function(name,...args){
    reads.push(name)
    return read(name,...args)
  },()=>{
    assert.deepEqual(record(),metadata)
    assert.deepEqual(reads,[])
    fs.writeFileSync(file('one'),JSON.stringify({...saved,title:'靠站',updated:'2036-01-01T00:00:00.000Z'}))
    const stamp=new Date(1700000000000)
    fs.utimesSync(file('one'),stamp,stamp)
    assert.equal(listProjects()[0].title,'靠站')
    const tmp=file('one')+'.new'
    fs.writeFileSync(tmp,JSON.stringify({...saved,title:'出站',updated:'2036-01-01T00:00:00.000Z'}))
    fs.utimesSync(tmp,stamp,stamp)
    assert.equal(fs.statSync(tmp).size,fs.statSync(file('one')).size)
    fs.renameSync(tmp,file('one'))
    assert.equal(record().title,'出站')
    assert.deepEqual(reads,[file('one'),file('one')])
    fs.unlinkSync(file('one'))
    assert.equal(record(),undefined)
  })
  saveProject(script('two'))
  assert.ok(listProjects().some(p=>p.id==='two'))
})

test('a damaged project cannot hide valid projects or be replaced by the startup example',async t=>{
  const {file,init,saveProject,readProject,listProjects}=await fixture(t)
  fs.writeFileSync(file('example'),'null')
  fs.writeFileSync(file('cut'),'{')
  init()
  const [demo]=listProjects()
  assert.equal(demo.title,'第七次日落')
  assert.notEqual(demo.id,'example')
  assert.throws(()=>saveProject(script('example')),/工程文件格式异常/)
  assert.equal(fs.readFileSync(file('example'),'utf8'),'null')
  assert.equal(fs.readFileSync(file('cut'),'utf8'),'{')
  const saved=saveProject(script('one'))
  fs.writeFileSync(file('number'),JSON.stringify({...saved,id:'number',updated:9}))
  fs.writeFileSync(file('wrong'),JSON.stringify(saved))
  fs.writeFileSync(file('bad'),JSON.stringify({...saved,id:'bad',scenes:[{...saved.scenes[0],lines:[null]}]}))
  fs.mkdirSync(file('directory'))
  init()
  assert.deepEqual(listProjects().map(p=>p.id).sort(),[demo.id,'one'].sort())
  const read=fs.readFileSync, reads=[]
  intercept(t,'readFileSync',(path,...options)=>{
    reads.push(path)
    return read(path,...options)
  },()=>listProjects())
  assert.deepEqual(reads,[])
  assert.deepEqual(readProject('one'),saved)
  fs.writeFileSync(file('example'),JSON.stringify({...saved,id:'example'}))
  assert.ok(listProjects().some(p=>p.id==='example'))
  const other=saveProject(script('transient'))
  intercept(t,'readFileSync',()=>{throw new Error('file busy')},()=>{
    assert.ok(!listProjects().some(p=>p.id===other.id))
  })
  assert.ok(listProjects().some(p=>p.id===other.id))
})

test('stale saves report a revision conflict and cannot recreate a removed project',async t=>{
  const {init,saveProject,readProject,file}=await fixture(t)
  init()
  const p=saveProject(script('one'))
  const next=saveProject({...p,title:'已保存'})
  assert.throws(()=>saveProject({...p,title:'旧稿'}),conflict)
  assert.deepEqual(readProject('one'),next)
  fs.unlinkSync(file('one'))
  assert.throws(()=>saveProject(next),conflict)
  assert.ok(!fs.existsSync(file('one')))
})

test('failed writes, concurrent changes and rename failures keep the original and leave no new temp file',async t=>{
  const {init,saveProject,readProject,file,projects}=await fixture(t)
  init()
  const p=saveProject(script('one'))
  const update=()=>saveProject({...p,title:'尝试保存'})
  fs.writeFileSync(file('one')+'.unrelated.tmp','keep')
  const before=fs.readdirSync(projects).sort()
  const write=fs.writeFileSync
  intercept(t,'writeFileSync',(fd,data)=>{
    write(fd,data.slice(0,16))
    throw new Error('storage full')
  },()=>assert.throws(update,/storage full/))
  assert.deepEqual(readProject('one'),p)
  intercept(t,'renameSync',()=>{throw new Error('rename failed')},()=>assert.throws(update,/rename failed/))
  assert.deepEqual(readProject('one'),p)
  const edited={...p,revision:'external',title:'另一份修改'}
  intercept(t,'writeFileSync',(fd,data)=>{
    write(fd,data)
    write(file('one'),JSON.stringify(edited))
  },()=>assert.throws(update,conflict))
  assert.deepEqual(readProject('one'),edited)
  assert.deepEqual(fs.readdirSync(projects).sort(),before)
})

test('stale takes are detached before media checks, respecting explicit replacements and locked timing',async t=>{
  const {init,saveProject,readProject,media,listProjects}=await fixture(t)
  init()
  for(const name of ['old.wav','new.wav'])fs.writeFileSync(media(name),'test')
  const p=script('one')
  const lines=p.scenes[0].lines
  for(const line of lines)Object.assign(line,{audio:'old.wav',audioDuration:6,duration:7})
  lines[1].locked=true
  lines.push({...lines[0],id:'third'})
  const old=saveProject(p)
  fs.unlinkSync(media('old.wav'))
  assert.deepEqual(readProject('one'),old)
  assert.ok(listProjects().some(p=>p.id==='one'))
  const next=structuredClone(old)
  const [rewrite,replaceSpeaker,replaceTake]=next.scenes[0].lines
  rewrite.text='晚安。'
  replaceSpeaker.speaker=rewrite.speaker
  replaceTake.text='明天见。'
  replaceTake.audio='missing.wav'
  assert.throws(()=>saveProject(next),/找不到素材 missing\.wav/)
  assert.equal(rewrite.audio,'old.wav')
  assert.deepEqual(readProject('one'),old)
  replaceTake.audio='new.wav'
  const result=saveProject(next)
  const [a,b,c]=result.scenes[0].lines
  assert.deepEqual([a.audio,a.audioDuration,a.duration],['',0,lineSeconds(a,false)])
  assert.deepEqual([b.audio,b.audioDuration,b.duration],['',0,7])
  assert.deepEqual(c,replaceTake)
  assert.deepEqual(readProject('one'),result)
})

test('media validation deduplicates each save and catches both missing files and directories in large casts',async t=>{
  const {init,validate,media}=await fixture(t)
  init()
  const p=script('one')
  const lines=p.scenes[0].lines
  for(let i=2;i<80;i++)lines.push({...lines[0],id:'more-'+i})
  for(const line of lines)line.audio='same.wav'
  fs.writeFileSync(media('same.wav'),'test')
  const stat=fs.statSync
  let calls=0
  intercept(t,'statSync',(...args)=>{calls++;return stat(...args)},()=>validate(p))
  assert.equal(calls,1)
  fs.unlinkSync(media('same.wav'))
  assert.throws(()=>validate(p),/找不到素材/)
  for(const [i,line] of lines.entries()){
    line.audio='take-'+i+'.wav'
    fs.writeFileSync(media(line.audio),'test')
  }
  assert.equal(validate(p),p)
  fs.unlinkSync(media('take-12.wav'))
  assert.throws(()=>validate(p),/找不到素材 take-12\.wav/)
  fs.mkdirSync(media('take-12.wav'))
  assert.throws(()=>validate(p),/找不到素材 take-12\.wav/)
})

test('moving lines between scenes and editing one shared take preserves all other bindings',async t=>{
  const {init,saveProject,readProject,media}=await fixture(t)
  init()
  fs.writeFileSync(media('shared.wav'),'shared recording')
  const p={id:'one',title:'交接',...parseScript('# 站台\n你：还在吗？\n小满：在。\n# 车上\n小满：在。\n门开了。')}
  const lines=p.scenes.flatMap(s=>s.lines)
  for(const line of lines)Object.assign(line,{audio:'shared.wav',audioDuration:4,duration:5})
  const first=saveProject(p)
  const untouched=saveProject({...p,id:'two'})
  const next=structuredClone(first)
  const [a,b]=next.scenes
  const changed=a.lines.pop()
  changed.text='下一站见。'
  b.lines.unshift(changed)
  next.scenes.reverse()
  const saved=saveProject(next)
  for(const line of saved.scenes.flatMap(s=>s.lines)){
    if(line.id===changed.id)assert.equal(line.audio,'')
    else assert.deepEqual(line,lines.find(original=>original.id===line.id))
  }
  assert.deepEqual(readProject('two'),untouched)
  assert.equal(fs.readFileSync(media('shared.wav'),'utf8'),'shared recording')
})

test('interrupted uploads can be retried and unrelated or damaged media are never overwritten',async t=>{
  const {init,mediaDir,media,upload}=await fixture(t)
  init()
  const data=Buffer.from('RIFF0000WAVE0123456789')
  const send=()=>upload(data,'audio')
  const write=fs.writeFileSync
  intercept(t,'writeFileSync',(fd,bytes)=>{
    write(fd,bytes.subarray(0,13))
    throw new Error('storage full')
  },()=>assert.throws(send,/storage full/))
  assert.deepEqual(fs.readdirSync(mediaDir),[])
  const {name}=send()
  assert.deepEqual(fs.readFileSync(media(name)),data)
  assert.deepEqual(send(),{name})
  fs.truncateSync(media(name),13)
  assert.throws(send,/同名素材内容异常/)
  assert.equal(fs.statSync(media(name)).size,13)
  fs.unlinkSync(media(name))
  const link=fs.linkSync
  intercept(t,'linkSync',(tmp,target)=>{
    write(target,'existing')
    link(tmp,target)
  },()=>assert.throws(send,{code:'EEXIST'}))
  assert.deepEqual(fs.readdirSync(mediaDir),[name])
  assert.equal(fs.readFileSync(media(name),'utf8'),'existing')
  fs.unlinkSync(media(name))
  intercept(t,'linkSync',()=>{throw Object.assign(new Error(),{code:'ENOTSUP'})},()=>{
    assert.deepEqual(send(),{name})
  })
  assert.deepEqual(fs.readdirSync(mediaDir),[name])
  assert.deepEqual(fs.readFileSync(media(name)),data)
})
