import {audit} from './director.mjs'
import {timecode} from './shared.mjs'

const $=selector=>document.querySelector(selector)
const notes={
  mp4:'视频始终包含字幕与已绑定配音。未配音的台词保留静音。',
  zip:'需安装 AnimaVN。导入包保留背景、单人立绘和对话，不含镜头、双人同屏和音频。',
  srt:'按镜头起止时间生成含说话人的 UTF-8 字幕。'
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function fileSize(size){
  if(size<1024)return size+' B'
  if(size<1024**2)return (size/1024).toFixed(1)+' KB'
  if(size<1024**3)return (size/1024**2).toFixed(1)+' MB'
  return (size/1024**3).toFixed(1)+' GB'
}

// Only the job watcher outlives the dialog. All panel requests and DOM updates
// are scoped to the current project and the specific dialog that initiated them.
export function exportPanel({api,modal,btn,esc,field,toast,getProject}){
  const header=$('header [data-act="export"]')
  let watch,view,pending=false

  function update(){
    const busy=pending||!!watch
    const own=watch?.projectId===getProject()?.id
    const percent=Math.round(100*(watch?.progress||0))+'%'
    header.classList.toggle('exporting',!!watch&&own)
    header.style.setProperty('--progress',percent)
    header.title=watch&&own?'正在导出 '+percent:'导出作品'
    if(!view)return
    const {start,blocked,bar,percentText,cancel,notice,controls}=view
    start.disabled=busy||blocked
    for(const control of controls)control.disabled=busy
    bar.hidden=!watch||!own
    cancel.hidden=bar.hidden
    cancel.disabled=!!watch?.cancelRequested
    percentText.textContent=bar.hidden?'':percent
    bar.value=watch?.progress||0
    notice.textContent=watch?.cancelRequested&&own?'正在取消导出，清理临时文件…':
      watch?(own?'正在导出 '+watch.format.toUpperCase()+'，关闭面板后仍会继续。':'另一工程正在导出，请稍后再试。'):
      pending?'正在提交导出任务…':''
  }
  async function history(panel){
    const version=++panel.query
    try{
      const items=await api('exports?projectId='+encodeURIComponent(panel.id))
      if(view!==panel||version!==panel.query)return
      panel.files.innerHTML=items.length?'<div class="download-list"><b>最近导出</b><small>当前工程 · 最多显示 5 份</small></div>'+
        items.map(item=>{
          const date=new Date(item.finished)
          const stamp=date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
          return '<a href="'+esc(item.url)+'" download>下载 '+esc(item.format.toUpperCase())+
            (item.size?'<small>'+esc(fileSize(item.size))+'</small>':'')+
            (item.revision===getProject().revision?'':'<small>其他版本</small>')+
            '<time datetime="'+date.toISOString()+'">'+esc(stamp)+'</time></a>'
        }).join(''):''
    }catch{
      if(view===panel&&panel.query===version){
        panel.files.innerHTML='<button>重新加载导出记录</button>'
        panel.files.firstChild.onclick=()=>history(panel)
      }
    }
  }
  function report(message,id){
    if(id!==getProject()?.id)return
    if(view?.id===id)view.result.textContent=message
    else toast(message)
  }
  async function follow(job){
    if(watch?.id===job.id)return
    watch=job
    update()
    let failures=0
    while(watch?.id===job.id&&watch.status==='running'){
      await delay(550)
      if(watch?.id!==job.id)return
      try{
        const status=await api('jobs/'+job.id)
        if(watch?.id!==job.id)return
        if(watch.cancelRequested&&status.status==='running')status.cancelRequested=true
        failures=0
        watch=status
        update()
      }catch{
        if(watch?.id!==job.id||++failures<3)continue
        watch=null
        update()
        report('无法确认导出进度，请重新打开导出面板查询。',job.projectId)
        return
      }
    }
    if(watch?.id!==job.id)return
    const completed=watch
    watch=null
    update()
    if(view?.id===job.projectId)history(view)
    report(completed.error||completed.historyWarning||'导出完成'+(view?'，文件已就绪。':'，请打开导出面板下载。'),job.projectId)
  }
  async function start(){
    const panel=view
    if(!panel||panel.start.disabled||watch||pending)return
    const project=getProject()
    pending=true
    panel.result.textContent=''
    panel.cancel.disabled=false
    update()
    try{
      // Serialize the same snapshot that was audited when opening the dialog.
      const job=await api('export',{project,format:$('#format').value,height:+$('#height').value,fps:+$('#fps').value})
      follow(job)
    }catch(e){
      report(e.message,project.id)
    }finally{pending=false;update()}
  }
  async function cancel(){
    if(!watch||!view||view.cancel.disabled||watch.projectId!==view.id)return
    const job=watch
    job.cancelRequested=true
    update()
    try{await api('cancel',{id:job.id})}
    catch(e){
      if(watch?.id===job.id){watch.cancelRequested=false;update();report(e.message,job.projectId)}
    }
  }
  function show(tl,active){
    const project=getProject()
    const issues=audit(project).sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
    const errors=issues.filter(issue=>issue.level==='error').length
    const voices=tl.entries.reduce((count,{line})=>count+Number(!!line.audio),0)
    modal('导出作品',
      '<div class="export-summary">'+tl.entries.length+' 个镜头　'+timecode(tl.duration)+'　'+voices+' 句有声</div>'+
      field('格式','<select id="format"><option value="mp4">MP4 视频 · H.264 + AAC</option><option value="srt">SRT 字幕 · 含说话人</option><option value="zip">AnimaVN 导入包 · ZIP</option></select>')+
      '<div id="movie"><div class="row">'+field('分辨率','<select id="height"><option value="720">1280 × 720</option><option value="1080">1920 × 1080</option></select>')+
      field('帧率','<select id="fps"><option>24</option><option>30</option></select>')+'</div>'+
      '<div id="movie-deps"><button id="export-check">检查导出环境</button><p role="status"></p></div></div>'+
      '<p id="detail">'+notes.mp4+'</p><div id="export-issues"></div>'+
      '<div id="export-state"><p role="status"></p><div class="row"><progress aria-label="导出进度" max="1" hidden></progress><span></span>'+
      btn('cancel','取消任务','','','hidden')+'</div><div role="status"></div></div><div id="progress"></div>',
      btn('start','开始导出','export','primary'))
    const panel=view={
      id:project.id,query:0,blocked:errors>0,files:$('#progress'),result:$('#export-state [role=status]:last-child'),
      notice:$('#export-state p'),bar:$('#export-state progress'),percentText:$('#export-state span'),
      controls:document.querySelectorAll('#format,#height,#fps'),start:$('#dialog [data-act=start]'),cancel:$('#dialog [data-act=cancel]')
    }
    const check=$('#export-check'),response=$('#movie-deps p'),controller=new AbortController()
    $('dialog').addEventListener('close',()=>{
      controller.abort()
      if(view===panel)view=null
    },{once:true})
    $('#format').onchange=e=>{
      $('#movie').hidden=e.target.value!=='mp4'
      $('#detail').textContent=notes[e.target.value]
    }
    check.onclick=async()=>{
      check.disabled=true
      response.textContent='正在检查 FFmpeg 和浏览器…'
      try{
        const result=await api('export/check',{},controller.signal)
        response.textContent=result.ready?'FFmpeg 和浏览器可用':result.issues.join(' ')
      }catch(e){response.textContent=e.message}
      finally{check.disabled=false}
    }
    if(issues.length){
      const numbers=new Map(tl.entries.map(({line},index)=>[line.id,index+1]))
      const list=$('#export-issues')
      list.innerHTML='<b>'+(errors?'需修复 '+errors+' 项 · ':'')+'建议 '+(issues.length-errors)+' 项</b><div></div>'
      const rows=list.lastChild
      const page=offset=>{
        rows.innerHTML=issues.slice(offset,offset+6).map(i=>btn('issue','第 '+numbers.get(i.lineId)+' 句 · '+
          esc(i.message),'',i.level==='error'?'warning blocking':'warning','data-value="'+esc(i.lineId)+'"')).join('')
        if(issues.length>6){
          rows.insertAdjacentHTML('beforeend','<div class="row"><button>上一页</button><small>'+(1+offset/6)+' / '+Math.ceil(issues.length/6)+'</small><button>下一页</button></div>')
          const {firstChild:prev,lastChild:next}=rows.lastChild
          prev.disabled=!offset;next.disabled=offset+6>=issues.length
          prev.onclick=()=>page(offset-6);next.onclick=()=>page(offset+6)
        }
      }
      page(0)
    }
    history(panel)
    if(active?.kind==='export')follow(active)
    else if(active?.kind==='dub'){
      panel.blocked=true
      panel.result.textContent='另有配音任务在执行，请在任务结束后重新打开。'
    }
    update()
  }
  return {show,start,cancel,follow,update}
}
