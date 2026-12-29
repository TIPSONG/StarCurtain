import {uid} from './shared.mjs'

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const header=({revision,updated,scenes,...fields})=>fields
const sceneInfo=({lines,...info})=>info
const sameOrder=(a,b)=>a.length===b.length&&a.every((item,i)=>item.id===b[i].id)
export const sameContent=(a,b)=>same(header(a),header(b))&&same(a.scenes,b.scenes)

// Merge at cue boundaries. Dialogue, actor binding, timing and audio for one
// cue travel together. Never guess an insertion order or split a recording.
export function mergeEdits(base,local,remote){
  if(!base||base.id!==local.id||base.id!==remote.id||base.revision!==local.revision)
    return {reason:'没有可比较的共同版本。'}
  if(sameContent(local,remote))return {project:remote,unchanged:true}
  if(sameContent(base,remote))return {project:{...local,revision:remote.revision,updated:remote.updated}}
  if(!same(base.actors,remote.actors)||!same(base.actors,local.actors))
    return {reason:'角色或音色有变化，请先保留两个版本。'}
  const order='场次或台词的数量、顺序有变化，请先保留两个版本。'
  if(!sameOrder(base.scenes,local.scenes)||!sameOrder(base.scenes,remote.scenes))return {reason:order}
  let reason,number=0,localLines=0,remoteLines=0
  function choose(original,mine,theirs,label){
    if(same(original,mine))return theirs
    if(same(original,theirs)||same(mine,theirs))return mine
    reason=label+'在两边都被修改过。'
  }
  const info=choose(header(base),header(local),header(remote),'工程设置')
  if(reason)return {reason}
  const scenes=[]
  for(const [i,scene] of base.scenes.entries()){
    const mine=local.scenes[i],theirs=remote.scenes[i]
    if(!sameOrder(scene.lines,mine.lines)||!sameOrder(scene.lines,theirs.lines))return {reason:order}
    const next=choose(sceneInfo(scene),sceneInfo(mine),sceneInfo(theirs),'第 '+(i+1)+' 场设置')
    if(reason)return {reason}
    const lines=[]
    for(const [j,line] of scene.lines.entries()){
      number++
      const left=mine.lines[j],right=theirs.lines[j]
      const selected=choose(line,left,right,'第 '+number+' 句')
      if(reason)return {reason}
      if(!same(line,left))localLines++
      if(!same(line,right))remoteLines++
      lines.push(selected)
    }
    scenes.push({...next,lines})
  }
  return {project:{...info,scenes,revision:remote.revision,updated:remote.updated},localLines,remoteLines}
}

const prefix='star-recovery:'
export function readDrafts(){
  const drafts=[]
  try{
    for(let i=0;i<sessionStorage.length;i++){
      const key=sessionStorage.key(i)
      if(!key?.startsWith(prefix))continue
      try{
        const draft=JSON.parse(sessionStorage.getItem(key))
        if(typeof draft?.project?.id==='string'&&typeof draft.project.title==='string'&&
           Array.isArray(draft.project.scenes))drafts.push({...draft,key})
      }catch{/* A damaged entry must not block other drafts. */}
    }
  }catch{/* Storage may be disabled by browser policy. */}
  return drafts.sort((a,b)=>b.time-a.time)
}
function clearDraft(key){
  try{sessionStorage.removeItem(key)}catch{}
}
function storeDraft(key,project,selected){
  try{
    sessionStorage.setItem(key,JSON.stringify({project,selected,time:Date.now()}))
    return true
  }catch{return false}
}

export function copyOf(project,title=project.title){
  return {...project,title:title.slice(0,95)+' · 副本',id:uid(),revision:undefined,updated:undefined}
}

export function downloadFile(blob,filename){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(blob)
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

export function downloadProject(project){
  downloadFile(new Blob([JSON.stringify(project)],{type:'application/json'}),'StarCurtain-'+project.id+'-backup.json')
}

// Backups use the native project format. Only display a safe summary before
// the server validates the full document and verifies each local asset.
export async function readBackup(file){
  if(file.size>40*1024*1024)throw new Error('备份文件请控制在 40 MB 以内')
  let data
  try{data=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
  catch{throw new Error('请选择 UTF-8 编码的星幕工程 JSON 文件')}
  if(typeof data?.id!=='string'||typeof data.title!=='string'||!data.title.trim()||
    !Array.isArray(data.actors)||!Array.isArray(data.scenes)||!data.scenes.length||
    data.scenes.some(scene=>!Array.isArray(scene?.lines)))throw new Error('请选择星幕工程备份，其他格式请从「导入剧本」打开')
  return data
}

function compareVersions(mine,theirs,esc){
  const rows=[]
  function add(label,left,right){
    rows.push('<article><b>'+esc(label)+'</b><p>本页　'+esc(left)+'</p><p>最新　'+esc(right)+'</p></article>')
  }
  if(mine.title!==theirs.title)add('工程名称',mine.title,theirs.title)
  const other=new Map(theirs.scenes.flatMap(s=>s.lines.map(l=>[l.id,l])))
  const names=p=>new Map(p.actors.map(a=>[a.id,a.name]))
  const left=names(mine),right=names(theirs)
  const phrase=(line,cast)=>line?(cast.get(line.speaker)||'旁白')+' · '+(line.text||'（空台词）'):'缺少此句'
  const fields={duration:'时长',emotion:'情绪',motion:'动作',shot:'景别',reaction:'反应',locked:'锁定',audio:'录音',pause:'停顿',direction:'演出备注'}
  for(const [index,line] of mine.scenes.flatMap(s=>s.lines).entries()){
    const latest=other.get(line.id)
    if(same(line,latest))continue
    const changes=Object.keys(fields).filter(k=>latest&&line[k]!==latest[k]).map(k=>fields[k])
    add(['第 '+(index+1)+' 句',...changes].join(' · '),phrase(line,left),phrase(latest,right))
    if(rows.length>=5)break
  }
  if(!rows.length)return ''
  return '<details open><summary>差异预览 · 最多 5 项</summary>'+rows.join('')+'</details>'
}

export function editorSaves({api,getProject,getSelected,modal,esc,restore,status,toast,syncRecordings}){
  const $=q=>document.querySelector(q)
  const dialog=$('dialog'),banner=$('#save-banner')
  // A fresh page has its own slot. Editing after closing a recovery prompt
  // cannot overwrite or clear a previous, still-unresolved draft.
  const key=prefix+uid()
  let base,writing,dirty=false,timer,failure,temporary=false,cue=null
  let edits=0,copying=false
  const pending=()=>dirty||!!writing
  const backup=()=>{
    if(pending()){
      temporary=storeDraft(key,getProject(),getSelected())
      if(failure)warn()
    }
  }
  function warn(){
    const conflict=failure.code==='REVISION_CONFLICT'
    status(conflict?'版本冲突':'保存失败','error')
    banner.hidden=false
    $('#save-message').textContent=(conflict?'另一处已更新工程，本页修改尚未保存。':failure.message+'。')+
      (temporary?'已暂存在当前标签页。':'暂存不可用，请先下载备份。')
    $('#save-retry').hidden=conflict
    $('#save-review').textContent=conflict?'比较版本':'保留修改'
  }
  function saved(){
    clearTimeout(timer)
    cue=null
    dirty=false
    failure=null
    temporary=false
    banner.hidden=true
    status('已保存')
  }
  function attach(project){
    clearDraft(key)
    base=structuredClone(project)
    saved()
  }
  function schedule(entry){
    edits++
    // Any structural change, multiple distinct cues or an uncertain prior
    // write requires a full snapshot. Never drop edits from the debounce.
    if(!dirty)cue=entry
    else if(cue?.line.id!==entry?.line.id)cue=null
    dirty=true
    clearTimeout(timer)
    if(failure?.code==='REVISION_CONFLICT'){
      timer=setTimeout(backup,420)
      return
    }
    status('保存中…','busy')
    timer=setTimeout(()=>save().catch(()=>{}),420)
  }
  async function commit(project,entry){
    if(!entry)return api('projects',project)
    const {sceneIndex,lineIndex,scene,line}=entry
    const original=base.scenes[sceneIndex]
    if(base.revision!==project.revision||original?.id!==scene.id||original.lines[lineIndex]?.id!==line.id)
      return api('projects',project)
    const result=await api('projects/'+project.id+'/line',{revision:project.revision,sceneId:scene.id,line})
    original.lines[lineIndex]=result.line
    base.revision=result.revision
    base.updated=result.updated
    return base
  }
  async function flush(){
    while(dirty&&!copying){
      const project=getProject(),entry=cue
      cue=null
      dirty=false
      try{
        const result=await commit(project,entry)
        // Undo may replace the in-memory object while this request is in
        // flight. Only its revision advances. New edits stay in the queue.
        const active=getProject()
        if(active.id!==project.id)return
        active.revision=result.revision
        active.updated=result.updated
        base=result
        failure=null
        if(!dirty){
          syncRecordings(result)
          clearDraft(key)
          saved()
        }
      }catch(error){
        cue=null
        dirty=true
        failure=error
        clearTimeout(timer)
        backup()
        throw error
      }
    }
  }
  async function save(){
    clearTimeout(timer)
    if(copying)throw new Error('正在另存副本，请稍等')
    if(writing)return writing
    if(!dirty)return
    if(failure?.code==='REVISION_CONFLICT'){backup();throw failure}
    writing=flush().finally(()=>{writing=null})
    return writing
  }
  // "Save a copy" must not flush a pending debounce or retry a failed write
  // to the original. A request already sent cannot be recalled.
  async function copy(title){
    clearTimeout(timer)
    copying=true
    const version=edits
    try{
      if(writing)await writing.catch(()=>{})
      if(version!==edits)throw new Error('工程已有新改动，请重新另存')
      return await api('projects',copyOf(getProject(),title))
    }catch(error){
      if(dirty&&!failure){failure=error;backup()}
      throw error
    }finally{
      copying=false
      if(version!==edits&&dirty)schedule()
    }
  }

  function recover(draft){
    const local=draft?.project||getProject()
    const origin=getProject()
    const position=draft?.selected??getSelected()
    const conflict=!draft&&failure?.code==='REVISION_CONFLICT'
    const title=draft?'恢复未保存的工程':conflict?'比较工程版本':'保留本页修改'
    modal(title,'<div id="recover-work"><b>'+esc(local.title)+'</b><p id="recovery-detail"></p>'+
      '<div id="recovery-diff"></div><p>另存副本会保留原工程。下载的 JSON 含工程数据和剧情记忆，图片和录音只保留引用。可从「工程管理」恢复。</p>'+
      '<p id="recovery-error" role="alert"></p></div>'+
      '<div class="row"><button id="recovery-download" class="secondary">下载 JSON</button>'+
      '<button id="recovery-discard">'+(draft?'放弃暂存':'载入最新版本')+'</button></div>',
      '<button id="recovery-copy" class="primary">另存副本</button>'+
      '<button id="recovery-merge" class="primary" hidden>合并保存</button>')
    const host=$('#recover-work'),detail=$('#recovery-detail'),error=$('#recovery-error')
    const copy=$('#recovery-copy'),merge=$('#recovery-merge')
    const current=()=>host.isConnected&&dialog.open&&origin===getProject()
    let busy=false
    function lock(e){if(busy)e.preventDefault()}
    dialog.addEventListener('cancel',lock)
    dialog.addEventListener('close',()=>dialog.removeEventListener('cancel',lock),{once:true})
    async function resolve(load){
      if(busy||!current())return
      busy=true
      for(const button of dialog.querySelectorAll('button'))button.disabled=true
      error.textContent=''
      try{
        const next=await load()
        if(!current())return
        if(draft)clearDraft(draft.key)
        restore(next,position)
      }catch(e){
        error.textContent=e.message
        if(e.code==='REVISION_CONFLICT')merge.hidden=true
      }finally{
        busy=false
        if(current())for(const button of dialog.querySelectorAll('button'))button.disabled=false
      }
    }
    $('#recovery-download').onclick=()=>downloadProject(local)
    copy.onclick=()=>resolve(()=>api('projects',copyOf(local)))
    $('#recovery-discard').onclick=()=>{
      if(!confirm(draft?'确定放弃这份未保存的暂存稿吗？':'确定放弃本页修改并载入最新版本吗？'))return
      if(draft){clearDraft(draft.key);dialog.close();return}
      resolve(()=>api('projects/'+local.id))
    }
    if(draft){
      detail.textContent=new Date(draft.time).toLocaleString('zh-CN')+' 的修改尚未保存。此暂存仅在当前标签页有效。'
      return
    }
    if(!conflict){detail.textContent=failure?.message||'本页修改尚未保存。';return}
    detail.textContent='正在比较本页和最新版本…'
    api('projects/'+local.id).then(latest=>{
      if(!current())return
      const result=mergeEdits(base,local,latest)
      if(!result.unchanged)$('#recovery-diff').innerHTML=compareVersions(local,latest,esc)
      if(result.reason){detail.textContent=result.reason;return}
      detail.textContent=result.unchanged?'最新版本已包含本页的所有修改。':
        (result.localLines!=null?'本页修改 '+result.localLines+' 句，另一处修改 '+result.remoteLines+' 句。':'')+
        '两边的改动可以合并。合并后会清空撤销记录。'
      copy.className='secondary'
      merge.hidden=false
      if(result.unchanged)merge.textContent='使用已保存版本'
      merge.onclick=()=>resolve(async()=>{
        if(!result.unchanged)return api('projects',result.project)
        const newest=await api('projects/'+local.id)
        if(newest.revision!==latest.revision)throw new Error('工程又有更新，请关闭面板重新比较。')
        return newest
      })
    }).catch(e=>{detail.textContent='无法读取最新版本。'+e.message})
  }
  function checkDrafts(){
    const project=getProject()
    for(const draft of readDrafts()){
      if(project&&draft.project.id===project.id&&sameContent(draft.project,project)){clearDraft(draft.key);continue}
      recover(draft)
      return
    }
  }
  function manual(){
    if(failure?.code==='REVISION_CONFLICT')return recover()
    save().catch(e=>toast(e.message))
  }
  $('#save-review').onclick=async()=>{
    clearTimeout(timer)
    if(writing)await writing.catch(()=>{})
    if(failure&&!dialog.open){backup();recover()}
  }
  $('#save-retry').onclick=manual
  window.addEventListener('beforeunload',e=>{
    if(!pending())return
    backup()
    e.preventDefault()
    e.returnValue=''
  })
  window.addEventListener('pagehide',backup)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)backup()})
  return {attach,schedule,pending,save,copy,manual,recover,checkDrafts,version:()=>edits}
}
