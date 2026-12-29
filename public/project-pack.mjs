// .starpack v1: 8-byte signature, uint32 LE manifest size, 32-byte SHA-256
// of the UTF-8 manifest, then the manifest and raw assets in listed order.
// Files are immutable Blob slices. Only one asset is hashed at a time.
const signature='STARPK01'
// Some download managers discard the suggested extension.
export const isPack=async file=>/\.starpack$/i.test(file.name)||await file.slice(0,signature.length).text()===signature
const prefix=44
const limit=40*1024*1024
export const validSize=size=>Number.isSafeInteger(size)&&size>16&&size<=limit
const utf8=new TextDecoder('utf-8',{fatal:true})
const hash=async bytes=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
const checksum=async blob=>Array.from(await hash(await blob.arrayBuffer()),b=>b.toString(16).padStart(2,'0')).join('')
const hasNameHash=/^([a-f0-9]{32})\.[a-z0-9]+$/
export const mediaKind=name=>/\.(png|jpe?g|webp)$/i.test(name)?'image':'audio'

function checkSize({size,name}){
  if(!validSize(size))
    throw new Error('素材缺失、过小或超过 40 MB，请检查 '+name)
}

async function fetchMedia(name,signal){
  // Do not silently substitute a cached copy if a file disappeared on disk.
  const response=await fetch('/media/'+encodeURIComponent(name),{signal,cache:'no-store'})
  if(!response.ok)throw new Error('无法读取素材 '+name)
  return response.blob()
}

export async function buildPack(project,items,{signal,progress,read=fetchMedia}){
  const files=[],parts=[]
  for(const item of items)checkSize(item)
  for(const {name,size} of items){
    signal.throwIfAborted()
    const blob=await read(name,signal)
    if(blob.size!==size)throw new Error('素材大小已改变，请重新打包 '+name)
    const digest=await checksum(blob)
    const savedHash=hasNameHash.exec(name)?.[1]
    if(savedHash&&!digest.startsWith(savedHash))throw new Error('素材内容与原文件名不符，请检查 '+name)
    parts.push(blob)
    files.push({name,size,digest})
    progress(files.length,items.length)
  }
  const manifest=new TextEncoder().encode(JSON.stringify({project,files}))
  if(manifest.length>limit)throw new Error('工程清单超过 40 MB，请拆分工程后打包。')
  const header=new Uint8Array(prefix)
  header.set(new TextEncoder().encode(signature))
  new DataView(header.buffer).setUint32(8,manifest.length,true)
  header.set(await hash(manifest),12)
  signal.throwIfAborted()
  return new Blob([header,manifest,...parts],{type:'application/octet-stream'})
}

export async function readPack(file){
  const header=new Uint8Array(await file.slice(0,prefix).arrayBuffer())
  if(header.length!==prefix||!header.subarray(0,8).every((v,i)=>v===signature.charCodeAt(i)))
    throw new Error('无法识别星幕工程包，请选择 .starpack 文件。')
  const length=new DataView(header.buffer).getUint32(8,true)
  let offset=prefix+length
  if(!length||length>limit||offset>file.size)throw new Error('工程包清单不完整或过大。')
  const bytes=await file.slice(prefix,offset).arrayBuffer()
  if(!(await hash(bytes)).every((v,i)=>v===header[i+12]))throw new Error('工程包清单校验失败，请重新获取原件。')
  let data
  try{data=JSON.parse(utf8.decode(bytes))}catch{throw new Error('工程包清单格式不正确。')}
  if(!data?.project||!Array.isArray(data.files))throw new Error('缺少工程或素材清单。')
  const assets=new Map()
  for(const entry of data.files){
    if(typeof entry?.name!=='string'||assets.has(entry.name)||typeof entry.digest!=='string'||!/^[0-9a-f]{64}$/.test(entry.digest))
      throw new Error('工程包素材清单有重复或无效记录。')
    checkSize(entry)
    const end=offset+entry.size
    if(end>file.size)throw new Error('工程包缺少部分素材，请重新获取原件。')
    assets.set(entry.name,{blob:file.slice(offset,end),digest:entry.digest})
    offset=end
  }
  if(offset!==file.size)throw new Error('工程包大小与清单不符。')
  return {project:data.project,assets}
}

export function matchAssets(assets,items){
  if(assets.size!==items.length||items.some(({name})=>!assets.has(name)))
    throw new Error('工程包中的素材与工程引用不一致。')
}

async function upload(name,blob,signal){
  const response=await fetch('/api/upload?kind='+mediaKind(name),{method:'POST',body:blob,signal})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error)
  return result.name
}

// items comes from the server's read-only validation of this exact snapshot.
// Verify all bytes before saving any media. Never write to an archive-supplied path.
export async function restoreAssets({project,assets},items,{signal,progress,write=upload}){
  matchAssets(assets,items)
  let done=0
  for(const [name,{blob,digest}] of assets){
    signal.throwIfAborted()
    if(await checksum(blob)!==digest)throw new Error('素材校验失败，请重新获取工程包。损坏的素材为 '+name)
    progress(++done,2*assets.size)
  }
  const names=new Map()
  for(const [name,{blob}] of assets){
    signal.throwIfAborted()
    names.set(name,await write(name,blob,signal))
    progress(++done,2*assets.size)
  }
  signal.throwIfAborted()
  const copy=structuredClone(project)
  for(const actor of copy.actors)for(const mood of Object.keys(actor.sprites)){
    if(actor.sprites[mood])actor.sprites[mood]=names.get(actor.sprites[mood])
  }
  for(const scene of copy.scenes){
    if(scene.bg)scene.bg=names.get(scene.bg)
    for(const line of scene.lines)if(line.audio)line.audio=names.get(line.audio)
  }
  return copy
}
