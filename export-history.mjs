import {lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {data,exportsDir,hasProject,validName} from './project.mjs'

const folder=join(data,'export-history')
const indexPath=id=>join(folder,id+'.json')
const filename=({id,format})=>'scene-'+id+'.'+format
const limit=100
const session=[]
const jobId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// The index contains no dialogue, full project objects, URLs or absolute paths.
// Rebuild every download URL from the same naming rule as the renderer.
function entry(value){
  const {id,format,revision,finished,size,mtimeMs}=value||{}
  if(typeof id!=='string'||!jobId.test(id)||!['mp4','srt','zip'].includes(format)||
     typeof revision!=='string'||!revision||revision.length>300||
     !Number.isSafeInteger(finished)||finished<1||finished>8.64e15||
     !Number.isSafeInteger(size)||size<1||!Number.isFinite(mtimeMs))return
  return {id,format,revision,finished,size,mtimeMs}
}
function load(projectId){
  try{
    const path=indexPath(projectId)
    const info=lstatSync(path,{throwIfNoEntry:false})
    if(!info?.isFile()||info.size>256*1024||!lstatSync(folder).isDirectory())return []
    const saved=JSON.parse(readFileSync(path,'utf8'))
    if(saved.version!==1||saved.projectId!==projectId||!Array.isArray(saved.items))return []
    return saved.items.slice(0,limit).map(entry).filter(Boolean)
  }catch{return []}
}
function records(projectId){
  // Retain a small fallback for this run if the disk fills up or an index
  // becomes unreadable. A later successful write includes those records too.
  const current=session.filter(item=>item.projectId===projectId).map(item=>item.record)
  const unique=new Map()
  for(const item of [...current,...load(projectId)])if(!unique.has(item.id))unique.set(item.id,item)
  return Array.from(unique.values()).sort((a,b)=>b.finished-a.finished).slice(0,limit)
}
function fileInfo(item){
  try{
    const info=lstatSync(join(exportsDir,filename(item)))
    if(info.isFile())return info
  }catch{/* Removed or no longer readable. */}
}
function known(projectId){
  return validName(projectId)&&!projectId.includes('.')&&hasProject(projectId)
}

// Only successful jobs with a saved revision enter history. Index failure
// cannot turn an already completed movie into a failed export.
export function recordExport(job){
  try{
    const {projectId}=job
    if(!known(projectId)||!job.revision)return false
    const info=fileInfo(job)
    const record=info&&entry({...job,size:info.size,mtimeMs:info.mtimeMs})
    if(!record)return false
    session.unshift({projectId,record})
    if(session.length>limit)session.pop()
    mkdirSync(folder,{recursive:true})
    if(!lstatSync(folder).isDirectory())return false
    const payload=JSON.stringify({version:1,projectId,items:records(projectId)})
    const temp=join(folder,randomUUID()+'.tmp')
    try{
      writeFileSync(temp,payload,{flag:'wx'})
      renameSync(temp,indexPath(projectId))
    }catch(error){
      if(error.code!=='EEXIST')try{unlinkSync(temp)}catch{}
      return false
    }
    return true
  }catch{return false}
}

export function recentExports(projectId){
  if(!known(projectId))return []
  const items=[]
  for(const item of records(projectId)){
    const info=fileInfo(item)
    if(!info||info.size!==item.size||info.mtimeMs!==item.mtimeMs)continue
    const {id,format,revision,finished,size}=item
    items.push({id,format,revision,finished,size,url:'/exports/'+filename(item)})
    if(items.length===5)break
  }
  return items
}
