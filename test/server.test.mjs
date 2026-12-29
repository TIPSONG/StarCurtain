import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile,unlink,readFile,readdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {studio} from './helpers/studio.mjs'

async function finish(api,job){
  for(let i=0;i<200 && job.status==='running';i++){
    await delay(50)
    job=await api('jobs/'+job.id)
  }
  return job
}

test('static revalidation and media ranges handle suffixes, seeks, empty media and HEAD',async t=>{
  const {origin,dir}=await studio(t)
  await writeFile(join(dir,'data','media','take.wav'),'0123456789')
  await writeFile(join(dir,'data','media','empty.wav'),'')
  const app=await fetch(origin+'/app.mjs')
  assert.match(await app.text(),/script/)
  assert.match(app.headers.get('cache-control'),/no-cache/)
  const tag=app.headers.get('etag')
  assert.ok(tag)
  const cached=await fetch(origin+'/app.mjs',{headers:{'If-None-Match':'"other", W/'+tag}})
  assert.equal(cached.status,304)
  assert.equal(await cached.text(),'')
  const get=(range,headers={},method='GET',file='take.wav')=>fetch(origin+'/media/'+file,{method,headers:{range,...headers}})
  const head=await get('bytes=-2',{},'HEAD')
  assert.equal(head.status,206)
  assert.equal(head.headers.get('content-range'),'bytes 8-9/10')
  assert.equal(head.headers.get('content-length'),'2')
  assert.equal(await head.text(),'')
  for(const [range,status,body] of [
    ['bytes=-2',206,'89'],['bytes=6-',206,'6789'],['bytes=8-52',206,'89'],
    ['bytes=8-8',206,'8'],['bytes=10-',416,''],['bytes=-0',416,''],
    ['bytes=7-1',416,''],['bytes=-20',206,'0123456789'],
    ['bytes=0-1,4-8',200,'0123456789']
  ]){
    const response=await get(range)
    assert.equal(response.status,status,range)
    if(status===416)assert.equal(response.headers.get('content-range'),'bytes */10')
    assert.equal(await response.text(),body,range)
  }
  assert.equal(await (await get('bytes=0-1',{'If-Range':'"stale"'})).text(),'0123456789')
  assert.equal(await (await get('bytes=0-1',{'If-Range':head.headers.get('etag')})).text(),'01')
  assert.equal((await get('bytes=0-',{},'GET','empty.wav')).status,416)
  assert.equal(await (await fetch(origin+'/media/empty.wav')).text(),'')
  assert.equal((await fetch(origin+'/media/unknown.wav')).status,404)
  assert.equal((await fetch(origin+'/media/take.wav',{headers:{Origin:'https://external.invalid'}})).status,403)
})

test('concurrent saves report a structured conflict and large valid scripts round-trip',async t=>{
  const {request,api}=await studio(t)
  const example=await api('projects/example')
  const fresh=await api('projects',{...example,title:'已由其他窗口保存'})
  const stale=await request('projects',example)
  assert.equal(stale.status,409)
  assert.equal((await stale.json()).code,'REVISION_CONFLICT')
  assert.deepEqual(await api('projects/example'),fresh)
  const scene=fresh.scenes[0]
  const lines=Array.from({length:950},(_,i)=>({...scene.lines[0],id:'l'+i,text:'字'.repeat(1990)}))
  const next=await api('projects',{...fresh,scenes:[{...scene,lines}]})
  assert.equal(next.scenes[0].lines.length,950)
  assert.equal((await api('projects/example')).revision,next.revision)
})

test('finished downloads survive a server restart, stay scoped to the project and omit removed files',async t=>{
  const {dir,api,restart}=await studio(t)
  const project=await api('projects/example')
  const copy=await api('projects',{...project,id:'copy',revision:undefined})
  const history=()=>api('exports?projectId=example')
  assert.deepEqual(await history(),[])
  const jobs=[]
  for(const target of [...Array(6).fill(project),copy]){
    const result=await finish(api,await api('export',{project:target,format:'srt'}))
    assert.equal(result.status,'done',result.error)
    assert.equal(result.historyWarning,undefined)
    jobs.push(result)
  }
  const items=await history()
  assert.equal(items.length,5)
  assert.ok(items.every(item=>item.revision===project.revision && item.format==='srt' && item.finished))
  assert.deepEqual(items.map(item=>item.id),jobs.slice(1,6).reverse().map(job=>job.id))
  await api('projects',{...project,title:'新版本'})
  const origin=await restart()
  assert.deepEqual(await history(),items)
  assert.deepEqual(await api('exports?projectId=EXAMPLE'),[])
  assert.deepEqual(await api('exports?projectId=../example'),[])
  assert.equal((await api('exports?projectId=copy')).length,1)
  assert.deepEqual(await api('exports'),[])
  const file=await fetch(origin+items[0].url)
  assert.match(file.headers.get('content-disposition'),/attachment/)
  assert.equal(items[0].size,Number(file.headers.get('content-length')))
  assert.match(await file.text(),/-->/)
  await unlink(join(dir,'data',items[0].url))
  assert.deepEqual((await history()).map(item=>item.id),jobs.slice(0,5).reverse().map(job=>job.id))
  await writeFile(join(dir,'data',items[1].url),'replacement')
  assert.equal((await history())[0].url,items[2].url)
  await unlink(join(dir,'data','projects','example.json'))
  assert.deepEqual(await history(),[])
  assert.equal((await api('exports?projectId=copy')).length,1)
})

test('the export index ignores malformed metadata and never searches for other files',async t=>{
  const {dir,api,restart}=await studio(t)
  const p=await api('projects/example')
  const project=await api('projects',{...p,memories:['private memory'],title:'private project'})
  const history=()=>api('exports?projectId=example')
  const render=()=>api('export',{project,format:'srt'}).then(job=>finish(api,job))
  const job=await render()
  const folder=join(dir,'data','export-history')
  const file=join(folder,'example.json')
  const raw=await readFile(file,'utf8')
  assert.doesNotMatch(raw,/private|日落|\/exports\//)
  const index=JSON.parse(raw),first=index.items[0]
  await writeFile(join(dir,'data','exports','scene-fffef173-f375-4ccb-a1f6-ec9d97425936.srt'),'orphan.srt')
  index.items=[null,{}, {...first,id:'../../secrets'}, {...first,format:'json'},
    {...first,url:'https://external.invalid/',extra:'private'},first]
  await writeFile(file,JSON.stringify(index))
  await restart()
  const items=await history()
  assert.deepEqual(items.map(record=>record.id),[job.id])
  assert.equal(items[0].url,job.url)
  assert.equal(items[0].extra,undefined)
  await writeFile(file,JSON.stringify({...index,projectId:'copy'}))
  assert.deepEqual(await history(),[])
  await writeFile(file,'broken')
  await restart()
  assert.deepEqual(await history(),[])
  const next=await render()
  assert.equal(next.status,'done')
  await restart()
  assert.deepEqual((await history()).map(item=>item.id),[next.id])
  assert.deepEqual(await readdir(folder),['example.json'])
  assert.equal(existsSync(join(dir,'data',job.url)),true)
})

test('index write failure leaves the download available and the next export retries persistence',async t=>{
  const {dir,api,restart}=await studio(t)
  const project=await api('projects/example')
  const blocked=join(dir,'data','export-history')
  await writeFile(blocked,'unrelated')
  const render=()=>api('export',{project,format:'srt'}).then(job=>finish(api,job))
  const history=async()=>(await api('exports?projectId=example')).map(item=>item.id)
  const first=await render()
  assert.equal(first.status,'done')
  assert.match(first.historyWarning,/未能保存导出记录/)
  assert.equal(await readFile(blocked,'utf8'),'unrelated')
  assert.deepEqual(await history(),[first.id])
  await unlink(blocked)
  const next=await render()
  assert.equal(next.historyWarning,undefined)
  await restart()
  assert.deepEqual(await history(),[next.id,first.id])
})

test('single-line saves verify revision, scene membership, recordings and assets before committing',async t=>{
  const {request,api,dir}=await studio(t)
  const p=await api('projects/example')
  await writeFile(join(dir,'data','media','old.wav'),'old take')
  Object.assign(p.scenes[0].lines[0],{audio:'old.wav',audioDuration:1})
  const current=await api('projects',{...p,memories:['保留这条记忆']})
  const scene=current.scenes[0],line=scene.lines[0]
  const payload={sceneId:scene.id,revision:current.revision,line:{...line,text:'全新的台词。'}}
  const route='projects/example/line'
  for(const invalid of [
    {...payload,revision:''},
    {...payload,sceneId:current.scenes[1].id},
    {...payload,line:{...line,id:'new'}},
    {...payload,line:{...line,audio:'missing.wav'}},
    {...payload,line:{...line,duration:0}}
  ])assert.equal((await request(route,invalid)).status,400)
  assert.deepEqual(await api('projects/example'),current)
  const result=await api(route,payload)
  assert.equal(result.line.text,payload.line.text)
  assert.equal(result.line.audio,'')
  assert.equal(result.line.audioDuration,0)
  assert.ok(!('scenes' in result||'memories' in result))
  const stale=await request(route,payload)
  assert.equal(stale.status,409)
  assert.equal((await stale.json()).code,'REVISION_CONFLICT')
  Object.assign(current,{revision:result.revision,updated:result.updated})
  scene.lines[0]=result.line
  assert.deepEqual(await api('projects/example'),current)
})

test('a missing video encoder prevents a combined job from starting speech synthesis',async t=>{
  const {dir,api}=await studio(t,{service:'voice',env:{FFMPEG_PATH:'missing-encoder-for-test',CHROME_PATH:'missing-browser-for-test'}})
  const pp=await api('projects/example')
  const saved=await api('projects',{...pp,narratorVoiceId:'p3',actors:pp.actors.map(a=>({...a,voiceId:'p1'}))})
  const args={id:saved.id,revision:saved.revision,exportMp4:true}
  const preview=await api('dub',args)
  assert.ok(preview.total>0)
  assert.equal(await api('jobs/current'),null)
  const report=await api('export/check',{})
  assert.equal(report.ready,false)
  assert.equal(report.ffmpeg,false)
  assert.equal(report.browser,false)
  assert.match(report.issues.join(' '),/FFmpeg/)
  const result=await finish(api,await api('dub',{...args,confirm:true}))
  assert.equal(result.status,'failed')
  assert.equal(result.completed,0)
  assert.match(result.error,/尚未配音/)
  assert.equal(existsSync(join(dir,'spoken.log')),false)
  assert.deepEqual(await api('projects/example'),saved)
})

test('Streamable HTTP checks video support and rebuilds download URLs after a restart',async t=>{
  const {restart,api}=await studio(t,{env:{FFMPEG_PATH:'missing-encoder-for-test',CHROME_PATH:'missing-browser-for-test'}})
  const project=await api('projects/example')
  const done=await finish(api,await api('export',{project,format:'srt'}))
  const origin=await restart()
  const reply=await fetch(origin+'/mcp',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'studio_outputs',arguments:{id:project.id,checkVideo:true}}})})
  const {result}=await reply.json()
  assert.ok(!result.isError,result.content[0].text)
  const outputs=JSON.parse(result.content[0].text)
  assert.equal(outputs.exports[0].url,origin+done.url)
  assert.equal(outputs.exports[0].revision,project.revision)
  assert.equal(outputs.video.ready,false)
  assert.equal(outputs.video.ffmpeg,false)
  assert.equal(await api('jobs/current'),null)
})
