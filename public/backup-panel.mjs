import {icon} from './icons.mjs'
import {emotions} from './shared.mjs'
import {downloadFile,downloadProject,readBackup,copyOf} from './recovery.mjs'
import {buildPack,isPack,readPack,restoreAssets,mediaKind,matchAssets,validSize} from './project-pack.mjs'

const $=selector=>document.querySelector(selector)
const sizeText=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
const summary=items=>{
  const pictures=items.filter(item=>mediaKind(item.name)==='image').length
  return pictures+' 张图片 · '+(items.length-pictures)+' 段录音'
}
const bar='<progress aria-label="素材处理进度" hidden max="1"></progress><p role="status"></p>'

export function backupFields(){
  return '<details id="project-backups"><summary>工程备份与恢复</summary>'+
    '<div class="pack-info"><strong>工程素材</strong><small id="pack-size"></small></div>'+
    '<div id="pack-issues"></div><button hidden id="pack-recheck">重新检查素材</button>'+
    '<p>两种备份都含本页剧本和剧情记忆。工程包还包含图片和录音，JSON 只保留引用。分享前请确认内容和授权。</p>'+
    '<div class="row"><button id="project-pack">'+icon('layers')+'下载工程包</button>'+
    '<button id="project-download">下载 JSON</button></div>'+
    '<button id="project-restore">'+icon('folder')+'恢复工程包或 JSON</button>'+
    '<div id="pack-result">'+bar+'<button hidden>取消打包</button></div></details>'
}

// A file can back multiple cues. Link to the first place that needs attention.
function locations(project){
  const found=new Map()
  function put(file,target){if(file&&!found.has(file))found.set(file,target)}
  project.actors.forEach((a,actor)=>{
    for(const [key,file] of Object.entries(a.sprites))
      put(file,{actor,label:a.name+' · '+emotions[key]+'立绘'})
  })
  let index=0
  for(const scene of project.scenes){
    if(scene.lines.length)put(scene.bg,{index,scene:true,label:scene.title+' · 背景'})
    for(const line of scene.lines){
      put(line.audio,{index,label:'第 '+(index+1)+' 句 · 配音'})
      index++
    }
  }
  return found
}

function showIssues(project,items,fix){
  const issues=$('#pack-issues')
  issues.replaceChildren()
  if(!items.length)return
  const targets=locations(project)
  const note=document.createElement('p')
  note.textContent='有 '+items.length+' 份素材缺失或大小异常。请先修复，或下载 JSON 保留编辑。'+
    (items.length>10?'下方列出前 10 份。':'')
  issues.append(note)
  for(const {name} of items.slice(0,10)){
    const target=targets.get(name)
    const button=document.createElement('button')
    button.disabled=!target
    button.textContent=target?target.label+'　→':name
    button.title=name
    button.onclick=()=>fix(target)
    issues.append(button)
  }
}

export function bindBackups({project,api,pick,modal,esc,switchProject,fix,toast,fail}){
  const dialog=$('dialog'),panel=$('#project-backups')
  const pack=$('#project-pack'),restore=$('#project-restore'),retry=$('#pack-recheck')
  const message=$('#pack-result p'),meter=$('#pack-result progress'),cancel=$('#pack-result button')
  const live=()=>panel.isConnected&&dialog.open
  let pending
  function busy(operation){
    pending=operation
    pack.disabled=!!pending||!retry.hidden
    restore.disabled=retry.disabled=!!pending
    meter.hidden=cancel.hidden=true
    meter.value=0
  }
  cancel.onclick=()=>pending?.abort()
  dialog.addEventListener('close',()=>pending?.abort(),{once:true})
  $('#project-download').onclick=()=>downloadProject(project)
  async function inspect(snapshot,signal){
    const items=await api('projects/media',snapshot,signal)
    if(!live())return
    const broken=items.filter(item=>!validSize(item.size))
    const bytes=items.reduce((sum,item)=>sum+item.size,0)
    $('#pack-size').textContent=summary(items)+(bytes?' · '+sizeText(bytes):'')
    showIssues(snapshot,broken,fix)
    retry.hidden=!broken.length
    if(!broken.length)return items
  }
  async function packProject(download){
    if(pending)return
    const operation=new AbortController()
    busy(operation)
    const {signal}=operation
    message.textContent='正在检查素材…'
    try{
      const snapshot=structuredClone(project)
      const items=await inspect(snapshot,signal)
      if(!live())return
      message.textContent=''
      if(!download||!items)return
      meter.hidden=cancel.hidden=false
      message.textContent='正在打包…'
      const blob=await buildPack(snapshot,items,{signal,progress(n,total){
        if(!live())operation.abort()
        meter.value=n/total
        message.textContent='正在打包素材 '+n+' / '+total
      }})
      if(!live())return
      const title=snapshot.title.slice(0,60).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')
      downloadFile(blob,'星幕-'+title+'.starpack')
      message.textContent='工程包已生成 · '+sizeText(blob.size)
    }catch(e){
      if(live())message.textContent=signal.aborted?'已取消打包。':e.message
    }finally{busy(null)}
  }
  retry.onclick=()=>packProject(false)
  panel.ontoggle=()=>{if(panel.open)packProject(false)}
  pack.onclick=()=>packProject(true)
  restore.onclick=()=>pick('.starpack,.json',async file=>{
    if(pending)return
    const operation=new AbortController()
    busy(operation)
    message.textContent='正在读取备份…'
    try{
      const archive=await isPack(file)?await readPack(file):null
      const data=archive?archive.project:await readBackup(file)
      if(!live())return
      const items=await api('projects/media',data,operation.signal)
      if(!live())return
      if(archive)matchAssets(archive.assets,items)
      preview(data,archive,items)
    }catch(e){if(live())message.textContent=e.message}
    finally{busy(null)}
  })

  function preview(data,archive,items){
    const count=data.scenes.reduce((sum,scene)=>sum+scene.lines.length,0)
    const missing=items.filter(item=>item.size==null)
    const text=archive?'将校验并导入 '+summary(items)+'，相同素材只保存一份。':
      missing.length?'本机缺少 '+missing.length+' 份素材，请先还原 data/media 目录。首个缺失文件为 '+esc(missing[0].name):'将使用本机已有的素材。'
    modal('恢复工程备份','<b>'+esc(data.title)+'</b><p>'+data.actors.length+' 位角色 · '+
      data.scenes.length+' 场 · '+count+' 句 · '+(data.memories?.length||0)+' 条剧情记忆</p>'+
      '<p>'+text+' 恢复将新建副本，保留原工程。</p><div id="restore-state">'+bar+'</div>'+
      '<p id="restore-error" class="warning" role="alert"></p>','<button class="primary" id="restore-project">恢复为副本</button>')
    const button=$('#restore-project'),error=$('#restore-error')
    const status=$('#restore-state p'),progress=$('#restore-state progress')
    const controller=new AbortController()
    const active=()=>button.isConnected&&dialog.open
    dialog.addEventListener('close',()=>controller.abort(),{once:true})
    button.onclick=async()=>{
      button.disabled=true
      error.textContent=''
      try{
        // Restoring media first can also repair references in the current
        // unsaved project. Never discard its changes to open a copy.
        let copy=data
        if(archive){
          progress.hidden=!items.length
          status.textContent='正在校验素材…'
          copy=await restoreAssets(archive,items,{signal:controller.signal,progress(n,total){
            if(!active())controller.abort()
            progress.value=n/total
            const half=total/2
            status.textContent=(n<=half?'正在校验 '+n:'正在导入 '+(n-half))+' / '+half
          }})
        }
        if(!active())return
        status.textContent='正在保存副本…'
        await switchProject(()=>api('projects',copyOf(copy)))
        toast('已恢复为副本')
      }catch(e){
        if(active())error.textContent=e.message
        else if(!controller.signal.aborted)fail(e)
      }finally{
        progress.hidden=true
        status.textContent=''
        button.disabled=false
      }
    }
  }
}
