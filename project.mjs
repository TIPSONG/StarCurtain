import {mkdirSync,existsSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs'
import {parseScript,lineSeconds} from './public/director.mjs'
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
function asset(file,pattern){
  if(file===''||file==null)return
  check(validName(file)&&pattern.test(file),'媒体文件名或格式不正确')
  check(existsSync(join(mediaDir,file)),'找不到素材 '+file)
}
export function validate(p){
  check(p&&goodId(p.id)&&str(p.title,100)&&p.title.trim()&&Array.isArray(p.actors)&&Array.isArray(p.scenes)&&p.scenes.length,'工程需要标题和至少一场戏')
  const actorIds=new Set(),sceneIds=new Set(),lineIds=new Set()
  check(str(p.narratorVoiceId??'',128),'旁白音色 ID 无效')
  if(p.memories!==undefined)check(Array.isArray(p.memories)&&p.memories.length<=500&&p.memories.every(m=>str(m,1000)),'剧情记忆最多 500 条，每条限 1000 字')
  const picture=/\.(png|jpe?g|webp)$/i
  for(const a of p.actors){
    check(goodId(a.id)&&!actorIds.has(a.id)&&str(a.name,48)&&a.name.trim()&&a.sprites&&typeof a.sprites==='object'&&!Array.isArray(a.sprites),'角色信息不完整或 ID 重复')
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
    check(goodId(s.id)&&!sceneIds.has(s.id)&&str(s.title,150)&&Array.isArray(s.lines),'场次名称或 ID 不正确')
    sceneIds.add(s.id)
    asset(s.bg,picture)
    for(const l of s.lines){
      check(goodId(l.id)&&!lineIds.has(l.id)&&str(l.text,2000)&&(!l.speaker||actorIds.has(l.speaker)),'台词 ID、字数或角色不正确')
      lineIds.add(l.id)
      check(number(l.duration,.1,900)&&number(l.audioDuration??0,0,900),'每句时长请在 0.1 到 900 秒之间')
      check(number(l.pause??0,0,2)&&str(l.direction??'',200),'演出备注或停顿无效')
      check(Object.hasOwn(emotions,l.emotion)&&Object.hasOwn(shots,l.shot)&&Object.hasOwn(motions,l.motion)&&(!l.reaction||Object.hasOwn(emotions,l.reaction)),'分镜参数无效')
      asset(l.audio,/\.(wav|mp3|m4a|ogg|flac)$/i)
    }
  }
  check(lineIds.size>0&&lineIds.size<=5000,'工程需要 1 到 5000 句台词')
  return p
}
function pathOf(id){check(goodId(id),'工程 ID 无效');return join(projects,id+'.json')}
export const readProject=id=>JSON.parse(readFileSync(pathOf(id),'utf8'))
export function saveProject(p){
  validate(p)
  const file=pathOf(p.id)
  const existing=existsSync(file)?readProject(p.id):null
  check(!existing||existing.revision===p.revision,'工程已在别处修改，请另存副本或刷新后再编辑')
  // A full-document client may submit yesterday's clip with today's dialogue.
  // Detach only unchanged bindings. Explicit replacement files and previously
  // imported takes stay intact on disk, including those used by other projects.
  if(existing){
    const recorded=new Map(existing.scenes.flatMap(s=>s.lines.filter(l=>l.audio).map(l=>[l.id,l])))
    for(const scene of p.scenes)for(const [index,line] of scene.lines.entries()){
      const prior=recorded.get(line.id)
      if(!prior || line.audio!==prior.audio ||
        (line.text===prior.text && (line.speaker||'')===(prior.speaker||'')))continue
      line.audio=''
      line.audioDuration=0
      if(!line.locked && prior.duration===line.duration)
        line.duration=Math.min(900,lineSeconds(line,index===scene.lines.length-1))
    }
  }
  const saved={...p,revision:randomUUID(),updated:new Date().toISOString()}
  const tmp=file+'.'+saved.revision+'.tmp'
  writeFileSync(tmp,JSON.stringify(saved,null,2)+'\n',{flag:'wx'})
  renameSync(tmp,file)
  return saved
}
export function init(){
  for(const dir of [projects,mediaDir,exportsDir])mkdirSync(dir,{recursive:true})
  if(!listProjects().length){
    const script=readFileSync(join(root,'example.txt'),'utf8')
    const demo=parseScript(script)
    demo.scenes.forEach(s=>s.backdrop='sunset')
    saveProject({id:'example',title:'第七次日落',...demo})
  }
}
export function listProjects(){
  return readdirSync(projects).filter(f=>f.endsWith('.json')).flatMap(f=>{
    try{
      const {id,title,updated,scenes}=readProject(f.slice(0,-5))
      return [{id,title,updated,lines:scenes.reduce((n,s)=>n+s.lines.length,0)}]
    }catch{return []}
  }).sort((a,b)=>b.updated.localeCompare(a.updated))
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
  if(!existsSync(join(mediaDir,name)))writeFileSync(join(mediaDir,name),b,{flag:'wx'})
  return {name}
}
