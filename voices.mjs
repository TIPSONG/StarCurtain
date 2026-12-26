import {execFile} from 'node:child_process'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {format,upload} from './project.mjs'

const base='http://127.0.0.1:3314/api/'
const formats={wav:'wav',mp3:'mp3',m4a:'mov',ogg:'ogg',flac:'flac'}
const MB=1024*1024
const problem=(message,status=502)=>Object.assign(new Error(message),{status})
const label=s=>typeof s==='string'&&s.trim().length>0

function speechBody(input){
  const {profile_id,emotion,text}=input??{}
  if(!label(profile_id))throw problem('请选择 AnimaVN 音色',400)
  if(emotion!=null&&typeof emotion!=='string')throw problem('配音情绪格式无效',400)
  if(typeof text!=='string'||!/[\p{L}\p{N}_]/u.test(text))throw problem('这句没有可朗读的文字',400)
  if([...text].length>500)throw problem('AnimaVN 每句最多 500 字，请先拆分台词',400)
  return JSON.stringify({profile_id,emotion,text})
}

async function bounded(response,limit){
  const chunks=[]
  let size=0
  for await(const chunk of response.body??[]){
    size+=chunk.length
    if(size>limit)throw problem('AnimaVN 返回内容过大，上限 '+limit/MB+' MB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// AnimaVN also returns its raw engine request, model paths and connection name.
// Only these explicitly selected fields may cross into the editor or MCP.
export async function explainVoice(input,signal){
  signal?.throwIfAborted()
  const body=speechBody(input)
  const timeout=AbortSignal.timeout(4000)
  try{
    const res=await fetch(base+'tts/explain',{method:'POST',body,redirect:'error',
      headers:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([signal,timeout]):timeout})
    if(!res.ok){
      await res.body?.cancel()
      // Older installs may not implement /explain. A missing endpoint isn't a bad voice.
      return {status:[400,422].includes(res.status)?'unavailable':'unknown'}
    }
    const {cached,how,emotion,mode}=JSON.parse(await bounded(res,MB))
    if(typeof cached!=='boolean'||typeof emotion!=='string'||emotion.length>80||
      !['exact','alias','nearest','default','pairing'].includes(how))return {status:'unknown'}
    return {status:cached?'cached':'generate',emotion,
      fallback:how==='nearest'||how==='default'||mode==='none'||!emotion}
  }catch{
    signal?.throwIfAborted()
    return {status:'unknown'}
  }
}

async function request(payload,signal){
  const list=payload===undefined
  try{
    const res=await fetch(base+(list?'voices':'tts/speak'),{redirect:'error',signal,
      ...(!list&&{method:'POST',headers:{'Content-Type':'application/json'},body:payload})})
    if(!res.ok){
      const data=await bounded(res,MB)
      let detail
      try{detail=JSON.parse(data).detail}catch{}
      const hint=label(detail)?' · '+detail.slice(0,300):''
      throw problem('AnimaVN 返回 HTTP '+res.status+hint,res.status)
    }
    if(!list)return await bounded(res,40*MB)
    const entries=JSON.parse(await bounded(res,8*MB))
    if(!Array.isArray(entries)||!entries.every(p=>label(p?.id)&&label(p.name)))throw problem('AnimaVN 音色列表格式无效')
    return entries.map(({id,name})=>({id,name}))
  }catch(e){
    if(signal.aborted){
      if(signal.reason?.name==='TimeoutError')throw problem(list?'读取 AnimaVN 音色列表超时':'AnimaVN 配音超时',504)
      signal.throwIfAborted()
    }
    if(e.status)throw e
    if(e instanceof SyntaxError)throw problem('AnimaVN 音色列表格式无效')
    throw problem('无法连接本机 AnimaVN，请检查 3314 端口和语音服务',503)
  }
}

// AnimaVN normally returns PCM WAV. Unknown chunks (LIST, JUNK, etc.) are word-aligned.
function wavMilliseconds(bytes){
  const invalid=()=>problem('AnimaVN 返回的 WAV 音频不完整或格式无效')
  const end=bytes.readUInt32LE(4)+8
  if(end>bytes.length)throw invalid()
  let rate,align
  for(let i=12;i+8<=end;){
    const tag=bytes.toString('ascii',i,i+4)
    const size=bytes.readUInt32LE(i+4)
    i+=8
    if(i+size>end)throw invalid()
    if(tag==='fmt '){
      if(size<16)throw invalid()
      const codec=bytes.readUInt16LE(i)
      if(codec!==1&&codec!==3)return null
      const channels=bytes.readUInt16LE(i+2),bits=bytes.readUInt16LE(i+14)
      rate=bytes.readUInt32LE(i+4)
      align=bytes.readUInt16LE(i+12)
      if(!rate||!align||![8,16,24,32,64].includes(bits)||align!==channels*bits/8||
          bytes.readUInt32LE(i+8)!==rate*align)throw invalid()
    }
    if(tag==='data'){
      if(!align||!size||size%align)throw invalid()
      // Multiply the integer sample count first so exact milliseconds stay exact.
      return (size/align)*1000/rate
    }
    i+=size+(size%2)
  }
  throw invalid()
}

// Seekable input also supports M4A with metadata at the end. Force the demuxer and local file protocol.
async function decodedMilliseconds(bytes,ext,signal){
  const dir=await mkdtemp(join(tmpdir(),'starcurtain-voice-'))
  try{
    const file=join(dir,'speech.'+ext)
    await writeFile(file,bytes,{signal,flag:'wx'})
    const {stdout}=await promisify(execFile)(process.env.FFMPEG_PATH||'ffmpeg',[
      '-nostdin','-v','error','-xerror','-protocol_whitelist','file','-f',formats[ext],'-i',file,
      '-map','0:a:0','-t','901','-ac','1','-ar','8000','-f','s16le','pipe:1'
    ],{signal,timeout:20000,encoding:'buffer',maxBuffer:16*MB,windowsHide:true})
    return stdout.length/16 // 8 mono samples per millisecond, 2 bytes per sample.
  }catch(e){
    signal.throwIfAborted()
    if(e.code==='ENOENT')throw problem('解析此配音格式需要 FFmpeg，请检查 FFMPEG_PATH')
    throw problem('无法解码 AnimaVN 返回的 '+ext.toUpperCase()+' 音频，请检查音频和 FFmpeg 配置')
  }finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}
}

export async function voices(input,signal){
  signal?.throwIfAborted()
  const list=input===undefined
  const timeout=AbortSignal.timeout(list?4000:120000)
  const result=await request(list?undefined:speechBody(input),signal?AbortSignal.any([signal,timeout]):timeout)
  signal?.throwIfAborted()
  if(list)return result
  const ext=format(result)
  if(!Object.hasOwn(formats,ext))throw problem('AnimaVN 未返回支持的音频，请检查配音服务')
  const ms=(ext==='wav'?wavMilliseconds(result):null)??await decodedMilliseconds(result,ext,signal)
  if(!(ms>0&&ms<=899000))throw problem('AnimaVN 配音时长无效或超出单句限制')
  signal?.throwIfAborted()
  return {...upload(result,'audio'),audioDuration:Math.ceil(ms)/1000}
}
