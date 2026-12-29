import {mkdirSync,lstatSync,readFileSync,readdirSync,renameSync,writeFileSync,statSync,
  openSync,closeSync,unlinkSync,linkSync,copyFileSync,constants} from 'node:fs'
import {parseScript,lineSeconds} from './public/director.mjs'
import {lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {emotions,motions,shots} from './public/shared.mjs'
export const root=import.meta.dirname
export const data=join(root,'data'), mediaDir=join(data,'media'), projects=join(data,'projects'), exportsDir=join(data,'exports')
export const validName=s=>typeof s==='string'&&/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,125}$/.test(s)&&!s.endsWith('.')&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)
const goodId=id=>validName(id)&&!id.includes('.')
const check=(test,message='工程格式不正确')=>{if(!test)throw new Error(message)}
const str=(s,n=300)=>typeof s==='string'&&s.length<=n
const number=(n,l,h)=>Number.isFinite(n)&&n>=l&&n<=h
// Loading a project must still allow users to replace a missing recording.
// The write path collects all referenced media and verifies them once.
function checkStructure(p,files){
  function asset(file,pattern){
    if(file===''||file==null)return
    check(validName(file)&&pattern.test(file),'媒体文件名或格式不正确')
    files?.add(file)
  }
  check(p&&goodId(p.id)&&str(p.title,100)&&p.title.trim()&&Array.isArray(p.actors)&&Array.isArray(p.scenes)&&p.scenes.length,'工程需要标题和至少一场戏')
  const actorIds=new Set(),sceneIds=new Set(),lineIds=new Set()
  check(str(p.narratorVoiceId??'',128),'旁白音色 ID 无效')
  if(p.memories!==undefined)check(Array.isArray(p.memories)&&p.memories.length<=500&&p.memories.every(m=>str(m,1000)),'剧情记忆最多 500 条，每条限 1000 字')
  const picture=/\.(png|jpe?g|webp)$/i
  for(const a of p.actors){
    check(goodId(a?.id)&&!actorIds.has(a.id)&&str(a.name,48)&&a.name.trim()&&a.sprites&&typeof a.sprites==='object'&&!Array.isArray(a.sprites),'角色信息不完整或 ID 重复')
    check(/^#[0-9a-f]{6}$/i.test(a.color)&&str(a.description??'',4000),'角色颜色或描述不正确')
    check(str(a.voiceId??'',128),'角色音色 ID 无效')
    check(number(a.scale??1,.3,5)&&number(a.offsetX??0,-1500,1500)&&number(a.offsetY??0,-1500,1500),'立绘位置或比例不正确')
    actorIds.add(a.id)
    for(const [emotion,file] of Object.entries(a.sprites)){
      check(Object.hasOwn(emotions,emotion),'立绘表情无效')
      asset(file,picture)
    }
  }
  for(const s of p.scenes){
    check(goodId(s?.id)&&!sceneIds.has(s.id)&&str(s.title,150)&&Array.isArray(s.lines),'场次名称或 ID 不正确')
    sceneIds.add(s.id)
    asset(s.bg,picture)
    for(const l of s.lines){
      check(goodId(l?.id)&&!lineIds.has(l.id)&&str(l.text,2000)&&(!l.speaker||actorIds.has(l.speaker)),'台词 ID、字数或角色不正确')
      lineIds.add(l.id)
      check(number(l.duration,.1,900)&&number(l.audioDuration??0,0,900),'每句时长请在 0.1 到 900 秒之间')
      check(number(l.pause??0,0,2)&&str(l.direction??'',200),'演出备注或停顿无效')
      check(Object.hasOwn(emotions,l.emotion)&&Object.hasOwn(shots,l.shot)&&Object.hasOwn(motions,l.motion)&&(!l.reaction||Object.hasOwn(emotions,l.reaction)),'分镜参数无效')
      asset(l.audio,/\.(wav|mp3|m4a|ogg|flac)$/i)
    }
  }
  check(lineIds.size>0&&lineIds.size<=5000,'工程需要 1 到 5000 句台词')
  return lineIds.size
}
function validatedProject(p,existing){
  const files=new Set()
  checkStructure(p,files)
  if(existing){
    const clean=clearOldRecordings(p,existing)
    // Validate only the files still referenced after a stale take is detached.
    if(clean!==p)return validatedProject(clean)
  }
  // One directory scan is much cheaper than thousands of stat calls on
  // Windows. Fall back to stat for case aliases and non-regular entries.
  if(files.size>=64){
    for(const entry of readdirSync(mediaDir,{withFileTypes:true})){
      if(entry.isFile())files.delete(entry.name)
      if(!files.size)break
    }
  }
  for(const file of files)check(statSync(join(mediaDir,file),{throwIfNoEntry:false})?.isFile(),'找不到素材 '+file)
  return p
}
export const validate=p=>validatedProject(p)
// Use the same reference checks as a save, but report missing files together.
// Include only assets referenced by this snapshot, never the whole library.
export async function inspectMedia(project){
  const files=new Set()
  checkStructure(project,files)
  const names=Array.from(files),items=[]
  for(let start=0;start<names.length;start+=24){
    const batch=await Promise.all(names.slice(start,start+24).map(async name=>{
      const info=await lstat(join(mediaDir,name)).catch(e=>{
        if(e.code!=='ENOENT')throw new Error('无法检查素材 '+name)
      })
      return {name,size:info?.isFile()?info.size:null}
    }))
    items.push(...batch)
  }
  return items
}
function pathOf(id){check(goodId(id),'工程 ID 无效');return join(projects,id+'.json')}
function fileStamp(file){
  const stat=statSync(file,{bigint:true,throwIfNoEntry:false})
  if(!stat)return
  check(stat.isFile(),'工程路径不是文件')
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
}
// Only summaries are retained. Every read and version check uses the file.
const summaries=new Map()
function loadProject(id){
  const contents=readFileSync(pathOf(id),'utf8')
  try{
    const project=JSON.parse(contents)
    check(project?.id===id&&str(project.revision)&&project.revision&&str(project.updated))
    const lines=checkStructure(project)
    return {project,lines}
  }catch{return}
}
export function readProject(id){
  const parsed=loadProject(id)
  check(parsed,'工程文件格式异常，请先备份并检查 '+id+'.json')
  return parsed.project
}
function conflict(){
  throw Object.assign(new Error('工程已在别处修改，请另存副本或刷新后再编辑'),{code:'REVISION_CONFLICT',status:409})
}
function clearOldRecordings(p,existing){
  // A full-document client may submit yesterday's clip with today's dialogue.
  // Detach only unchanged bindings. Explicit replacement files and previously
  // imported takes stay intact on disk, including those used by other projects.
  const recorded=new Map()
  for(const scene of existing.scenes)for(const line of scene.lines)if(line.audio)recorded.set(line.id,line)
  if(!recorded.size)return p
  let scenes
  for(const [i,scene] of p.scenes.entries()){
    let lines
    for(const [index,line] of scene.lines.entries()){
      const prior=recorded.get(line.id)
      if(!prior || line.audio!==prior.audio ||
        (line.text===prior.text && (line.speaker||'')===(prior.speaker||'')))continue
      const next={...line,audio:'',audioDuration:0}
      if(!line.locked && prior.duration===line.duration)
        next.duration=Math.min(900,lineSeconds(next,index===scene.lines.length-1))
      lines??=scene.lines.slice()
      lines[index]=next
    }
    if(!lines)continue
    scenes??=p.scenes.slice()
    scenes[i]={...scene,lines}
  }
  return scenes?{...p,scenes}:p
}
function stageFile(file,contents,publish){
  const tmp=file+'.'+randomUUID()+'.tmp'
  const fd=openSync(tmp,'wx')
  try{
    try{writeFileSync(fd,contents)}finally{closeSync(fd)}
    publish(tmp)
  }catch(error){
    try{unlinkSync(tmp)}catch{}
    throw error
  }
}
function writeRevision(id,revision,update){
  const file=pathOf(id)
  const stamp=fileStamp(file)
  const existing=stamp?readProject(id):null
  if(existing ? existing.revision!==revision : revision!=null)conflict()
  const next=validatedProject(update(existing),existing)
  const saved={...next,revision:randomUUID(),updated:new Date().toISOString()}
  stageFile(file,JSON.stringify(saved,null,2)+'\n',tmp=>{
    if(fileStamp(file)!==stamp)conflict()
    renameSync(tmp,file)
  })
  summaries.delete(saved.id)
  return saved
}
export function saveProject(p){
  return writeRevision(p?.id,p?.revision,()=>p)
}
// The editor can send a single changed cue. Look it up by stable IDs, then
// run the exact same revision, recording and media checks as a full save.
export function saveLine(id,{revision,sceneId,line}){
  check(str(revision)&&revision&&goodId(sceneId)&&goodId(line?.id),'保存台词需要工程版本、场次和台词 ID')
  let sceneIndex,lineIndex
  const saved=writeRevision(id,revision,current=>{
    sceneIndex=current.scenes.findIndex(s=>s.id===sceneId)
    check(sceneIndex>=0,'未找到该场次')
    const scenes=current.scenes.slice()
    const scene=scenes[sceneIndex]
    const lines=scene.lines.slice()
    lineIndex=lines.findIndex(l=>l.id===line.id)
    check(lineIndex>=0,'本场未找到该句台词')
    lines[lineIndex]=line
    scenes[sceneIndex]={...scene,lines}
    return {...current,scenes}
  })
  return {id,revision:saved.revision,updated:saved.updated,line:saved.scenes[sceneIndex].lines[lineIndex]}
}
function summary(id){
  try{
    const stamp=fileStamp(pathOf(id))
    if(!stamp)return
    const cached=summaries.get(id)
    if(cached?.stamp===stamp)return cached.info&&{...cached.info}
    const parsed=loadProject(id)
    // A bad document only needs reparsing when it changes. Transient I/O
    // errors still reach the catch block and are retried on the next list.
    if(!parsed){
      summaries.set(id,{stamp})
      return
    }
    const {project:{title,updated},lines}=parsed
    const info={id,title,updated,lines}
    summaries.set(id,{stamp,info})
    return {...info}
  }catch{
    summaries.delete(id)
  }
}
export const hasProject=id=>!!summary(id)
function projectIds(){
  return readdirSync(projects).filter(f=>f.endsWith('.json')).map(f=>f.slice(0,-5))
}
export function init(){
  for(const dir of [projects,mediaDir,exportsDir])mkdirSync(dir,{recursive:true})
  if(!projectIds().some(summary)){
    const script=readFileSync(join(root,'example.txt'),'utf8')
    const demo=parseScript(script)
    demo.scenes.forEach(s=>s.backdrop='sunset')
    const id=lstatSync(pathOf('example'),{throwIfNoEntry:false})?randomUUID():'example'
    saveProject({id,title:'第七次日落',...demo})
  }
}
export function listProjects(){
  const ids=new Set(projectIds())
  for(const id of summaries.keys())if(!ids.has(id))summaries.delete(id)
  return Array.from(ids,summary).filter(Boolean).sort((a,b)=>b.updated.localeCompare(a.updated))
}
export function format(b){
  const first=b.toString('latin1',0,4),tag=b.toString('latin1',8,12)
  if(first==='RIFF')return {WAVE:'wav',WEBP:'webp'}[tag]
  if(first==='OggS')return 'ogg'
  if(first==='fLaC')return 'flac'
  if(first==='\x89PNG')return 'png'
  if(first.startsWith('\xff\xd8\xff'))return 'jpg'
  if(first.startsWith('ID3')||(b[0]===255&&(b[1]&224)===224))return 'mp3'
  if(b.toString('latin1',4,8)==='ftyp')return 'm4a'
}
export function upload(b,kind){
  const ext=format(b), isImage=['png','jpg','webp'].includes(ext)
  check(ext&&b.length>16&&((kind==='image'&&isImage)||(kind==='audio'&&!isImage)),'图片支持 PNG、JPG、WebP，配音支持 WAV、MP3、M4A、OGG、FLAC')
  const name=createHash('sha256').update(b).digest('hex').slice(0,32)+'.'+ext
  const file=join(mediaDir,name)
  const existing=statSync(file,{throwIfNoEntry:false})
  if(existing){
    check(existing.isFile()&&existing.size===b.length&&readFileSync(file).equals(b),'同名素材内容异常，请先备份并检查 '+name)
  }else stageFile(file,b,tmp=>{
    // Publish complete media without overwriting another writer's file.
    // On volumes without hard links keep the exclusive-create guarantee.
    try{linkSync(tmp,file)}catch(error){
      if(!['EPERM','ENOSYS','ENOTSUP','EOPNOTSUPP'].includes(error.code))throw error
      copyFileSync(tmp,file,constants.COPYFILE_EXCL)
    }
    unlinkSync(tmp)
  })
  return {name}
}
