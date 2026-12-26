import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {execFileSync} from 'node:child_process'
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// One second of silence. Odd-length JUNK verifies RIFF padding before the PCM payload.
function wav(samples=8000){
  const b=Buffer.alloc(56+samples*2)
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
  b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
  b.write('JUNK',36);b.writeUInt32LE(3,40)
  b.write('data',48);b.writeUInt32LE(samples*2,52)
  return b
}

const line={profile_id:'v1',emotion:'开心',text:'明天见。'}
test('AnimaVN loopback proxy',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'starcurtain-audio-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}))
  const media=join(dir,'data','media')
  await mkdir(media,{recursive:true})
  await mkdir(join(dir,'public'))
  for(const f of ['voices.mjs','project.mjs','public/director.mjs','public/shared.mjs']){
    await copyFile(join(import.meta.dirname,'..',f),join(dir,f))
  }
  const {voices,explainVoice}=await import(pathToFileURL(join(dir,'voices.mjs')))
  const requests=[]
  let respond
  const stub=createServer(async(req,res)=>{
    let raw=''
    req.setEncoding('utf8')
    for await(const part of req)raw+=part
    requests.push([req.method,req.url,raw?JSON.parse(raw):null])
    respond(res)
  })
  await new Promise((resolve,reject)=>stub.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>{stub.closeAllConnections();stub.close()})
  // Never contact a developer's actual AnimaVN instance, even if one is running.
  const realFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',(url,options)=>{
    const {origin,pathname}=new URL(url)
    assert.equal(origin,'http://127.0.0.1:3314')
    assert.equal(options.redirect,'error')
    return realFetch('http://127.0.0.1:'+stub.address().port+pathname,options)
  })
  await t.test('profiles are filtered; invalid lines fail before synthesis',async()=>{
    respond=res=>res.end(JSON.stringify([{id:'v1',name:'车站',ref_path:'local.wav',params:{}}]))
    assert.deepEqual(await voices(),[{id:'v1',name:'车站'}])
    assert.deepEqual(requests,[['GET','/api/voices',null]])
    for(const body of [null,{}, {...line,profile_id:''},{...line,text:' …！ '},{...line,text:'好'.repeat(501)}]){
      await assert.rejects(voices(body),{status:400})
    }
    assert.equal(requests.length,1)
  })
  await t.test('service errors, malformed profiles and corrupt audio leave no files',async()=>{
    respond=res=>res.end('<html>')
    await assert.rejects(voices(),/音色列表/)
    respond=res=>res.end('[{"id":"only"}]')
    await assert.rejects(voices(),/音色列表/)
    respond=res=>{res.writeHead(404);res.end('{"detail":"声音不存在"}')}
    await assert.rejects(voices(line),{status:404,message:/声音不存在/})
    for(const data of [Buffer.alloc(0),Buffer.from('{"error":"failed"}'),wav().subarray(0,120)]){
      respond=res=>res.end(data)
      await assert.rejects(voices(line),{status:502})
    }
    assert.deepEqual(await readdir(media),[])
  })
  await t.test('aborting before headers or during body closes the upstream connection', {timeout:6000},async()=>{
    for(const sendPart of [false,true]){
      const started=Promise.withResolvers(),closed=Promise.withResolvers()
      respond=res=>{
        res.once('close',closed.resolve)
        if(sendPart)res.write(wav().subarray(0,60))
        started.resolve()
      }
      const controller=new AbortController()
      const operation=voices(sendPart?line:undefined,controller.signal)
      await started.promise
      if(sendPart)await new Promise(resolve=>setTimeout(resolve,30))
      controller.abort()
      await assert.rejects(operation,{name:'AbortError'})
      await closed.promise
    }
    assert.deepEqual(await readdir(media),[])
  })
  await t.test('explain only forwards speech fields and removes private engine and error details',async()=>{
    for(const [how,fallback] of [['exact',false],['alias',false],['default',true],['nearest',true]]){
      const cached=how==='alias'
      respond=res=>res.end(JSON.stringify({cached,how,emotion:'喜悦',mode:'ref',
        request:{token:'secret'},gpt_weights:'private.pt',connection_name:'local'}))
      const result=await explainVoice({...line,fresh:true,tuning:{}})
      assert.deepEqual(requests.at(-1),['POST','/api/tts/explain',line])
      assert.deepEqual(result,{status:cached?'cached':'generate',emotion:'喜悦',fallback})
    }
    for(const status of [400,404,422,502]){
      respond=res=>{res.writeHead(status);res.end('{"detail":"private path"}')}
      assert.deepEqual(await explainVoice(line),{status:[400,422].includes(status)?'unavailable':'unknown'})
    }
    respond=res=>res.end('{"cached":"yes","request":"secret"}')
    assert.deepEqual(await explainVoice(line),{status:'unknown'})
    assert.deepEqual(await readdir(media),[])
  })
  let source
  await t.test('PCM is timed and saved unchanged; only the selected fields are forwarded',async()=>{
    respond=res=>res.end(wav())
    const {name,audioDuration}=await voices({...line,fresh:true,tuning:{}})
    assert.deepEqual(requests.at(-1),['POST','/api/tts/speak',line])
    assert.equal(audioDuration,1)
    assert.match(name,/\.wav$/)
    source=join(media,name)
    assert.deepEqual(await readFile(source),wav())
    for(const samples of [8001,8008,16056]){
      respond=res=>res.end(wav(samples))
      assert.equal((await voices(line)).audioDuration,Math.ceil(samples/8)/1000)
    }
  })
  const binary=process.env.FFMPEG_PATH
  await t.test('compressed responses are measured before saving', {skip:!binary&&'set FFMPEG_PATH'},async()=>{
    const encoded=join(dir,'speech.flac')
    execFileSync(binary,['-nostdin','-v','error','-i',source,encoded],{windowsHide:true})
    const flac=await readFile(encoded)
    respond=res=>res.end(flac)
    const {name,audioDuration}=await voices(line)
    assert.equal(audioDuration,1)
    assert.match(name,/\.flac$/)
    assert.deepEqual(await readFile(join(media,name)),flac)
  })
})
