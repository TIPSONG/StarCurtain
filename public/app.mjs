import {icon} from './icons.mjs'
import {parseScript,autoDirect,audit} from './director.mjs'
import {uid,emotions,motions,shots,picture,indexAt,media,timecode,scriptPrompt,visibleListeners} from './shared.mjs'
import {prepareStage,preload,paint} from './stage.mjs'
import {assignVoices,bindRecording} from './dubbing.mjs'
import {showVoices} from './dub-panel.mjs'
import {showAuthor,showImport} from './author-panel.mjs'
const $=q=>document.querySelector(q)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const btn=(a,label='',ic='',cls='',attr='')=>'<button class="'+cls+'" data-act="'+a+'" '+attr+'>'+(ic?icon(ic):'')+label+'</button>'
const options=(obj,v)=>Object.entries(obj).map(([key,value])=>'<option value="'+esc(key)+'" '+(key===v?'selected':'')+'>'+esc(value)+'</option>').join('')
const field=(title,html)=>'<label><span>'+title+'</span>'+html+'</label>'
const input=(id,value,attrs='')=>'<input id="'+id+'" value="'+esc(value)+'" '+attrs+'>'
const avatar=(a,mood)=>{
  const file=picture(a,mood)
  return '<div class="avatar" style="--tone:'+(a?.color||'#b3c8dd')+'">'+(file?'<img src="'+media(file)+'" style="width:'+((a.scale||1.4)>2?170:132)+'%" alt="">':esc(a?.name[0]||'旁'))+'</div>'
}
const canvas=$('canvas'), dialog=$('dialog'),sound=new Audio()
let project,tl,selected=0,now=0,playing=false,clock=0,captions=true,leftTab='script'
let dirty=false,writing,timer,toastTimer,undo=[],redo=[],job,draft,zoom=24,epoch=0,animation
const current=()=>tl.entries[selected]
const status=msg=>$('#status').textContent=msg
function toast(message){
  const host=dialog.open?dialog:document.body
  if($('#toast').parentElement!==host)host.append($('#toast'))
  $('#toast').textContent=message
  $('#toast').classList.add('show')
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3600)
}
const fail=e=>toast(e.message||String(e))
async function api(path,data,signal){
  const r=await fetch('/api/'+path,data===undefined?{signal}:{signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const result=await r.json()
  if(!r.ok)throw new Error(result?.error||'请求失败')
  return result
}
async function save(){
  clearTimeout(timer)
  if(writing)await writing
  if(!dirty)return
  dirty=false
  const p=project
  writing=api('projects',p).then(saved=>{
    if(project.id===saved.id){project.revision=saved.revision;project.updated=saved.updated}
    if(!dirty)status('已保存')
  }).catch(e=>{dirty=true;status('保存失败');throw e}).finally(()=>{writing=null})
  await writing
  if(dirty)await save()
}
function schedule(){
  dirty=true;status('保存中…')
  clearTimeout(timer)
  timer=setTimeout(()=>save().catch(fail),420)
}
function snapshot(){return {project:structuredClone(project),selected}}
function mark(){
  pause()
  undo.push(snapshot())
  if(undo.length>60)undo.shift()
  redo=[]
}
function change(fn){
  mark();fn();refresh();schedule()
}
function historyMove(from,to){
  if(!from.length)return
  pause();to.push(snapshot())
  const state=from.pop()
  selected=state.selected
  project={...state.project,revision:project.revision}
  refresh();schedule()
}
function modal(title,content,foot=''){
  pause()
  $('#dialog').innerHTML='<div class="cap">'+esc(title)+'<div class="grow"></div>'+btn('close','','x','','aria-label="关闭"')+'</div><div class="dialog-body">'+content+'</div>'+(foot?'<footer>'+foot+'</footer>':'')
  if(!dialog.open)dialog.showModal()
}
function openProject(p){
  pause()
  project=p
  selected=0;undo=[];redo=[];dirty=false
  try{localStorage.setItem('star-project',p.id)}catch{/* Remembering the last project is optional. */}
  dialog.close()
  status('已保存')
  leftTab='script';refresh()
}
function draw(){
  paint(canvas,tl,now,{captions})
  $('#clock').textContent=timecode(now)
  const x=now*zoom
  $('#cursor').style.transform='translateX('+x+'px)'
  const rail=$('#rail')
  if(x<rail.scrollLeft||x>rail.scrollLeft+rail.clientWidth-10)rail.scrollLeft=Math.max(0,x-rail.clientWidth*.25)
}
function prepare(){
  const stamp=++epoch
  preload([current()]).then(()=>{
    if(stamp===epoch)draw()
    return preload(tl.entries.slice(selected+1,selected+4))
  }).catch(fail)
}
function refresh(){
  tl=prepareStage(project)
  selected=Math.min(Math.max(selected,0),tl.entries.length-1)
  now=current().start
  $('#title').textContent=project.title
  $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length
  renderLeft();renderRight();renderTracks();prepare()
}
function renderLeft(){
  for(const tab of ['script','actors'])$('[data-act="'+tab+'"]').classList.toggle('chosen',tab===leftTab)
  const list=$('#script')
  if(leftTab==='actors'){
    list.innerHTML=project.actors.map((a,i)=>btn('actor',avatar(a,'neutral')+'<div><b>'+esc(a.name)+'</b><small>'+Object.values(a.sprites).filter(Boolean).length+' 张立绘</small></div><span class="grow"></span>'+icon('edit'),'','person','data-idx="'+i+'"')).join('')||'<p>添加角色和表情差分，或导入带角色名的台词。</p>'
    $('#append').innerHTML=btn('actor','添加角色','plus')
    return
  }
  list.innerHTML=tl.entries.map(({line,scene,actor,lineIndex,sceneIndex},i)=>{
    const title=lineIndex?'':btn('scene','<small>'+String(sceneIndex+1).padStart(2,'0')+'</small>'+esc(scene.title)+'<span class="grow"></span>'+icon('edit'),'','scene','data-idx="'+i+'"')
    return title+btn('select',avatar(actor,line.emotion)+'<div><div class="who"><b style="color:'+(actor?.color||'#bac8dd')+'">'+esc(actor?.name||'旁白')+'</b><span class="grow"></span>'+(line.audio?icon('audio'):'')+'<small>'+line.duration.toFixed(1)+'s</small></div><div class="copy">'+esc(line.text||'（空台词）')+'</div></div>','','line'+(selected===i?' active':''),'data-idx="'+i+'"')
  }).join('')
  $('#append').innerHTML=btn('add','添加台词','plus')+btn('addScene','新场次','plusbox')
  list.querySelector('.active')?.scrollIntoView({block:'nearest'})
}
function renderRight(){
  const {actor,line,scene}=current()
  const listeners=visibleListeners(current())
  const listenerName=listeners.length===1?esc(listeners[0].name):'同屏角色'
  const speakers={'':'旁白',...Object.fromEntries(project.actors.map(a=>[a.id,a.name]))}
  $('#sceneName').textContent=scene.title
  showLock(line)
  const moods=Object.entries(emotions).map(([key,name])=>{
    const custom=actor?.sprites?.[key]
    return btn('emotion',avatar(actor,key)+'<span>'+name+'</span>','',line.emotion===key?'picked':'','data-value="'+key+'" title="'+(custom?name:name+' · 沿用默认立绘')+'"')
  }).join('')
  const controls=(name,set)=>'<select data-field="'+name+'">'+options(set,line[name])+'</select>'
  $('#inspector').innerHTML=
  '<section>'+field('说话人',controls('speaker',speakers))+
  field('台词','<textarea rows="3" data-field="text" maxlength="2000" placeholder="写下这一句…">'+esc(line.text)+'</textarea>')+
  (line.ja?'<details><summary>原文</summary><p>'+esc(line.ja)+'</p></details>':'')+
  (line.direction||line.pause!=null?'<p class="direction">'+[esc(line.direction),line.pause!=null&&'停顿 '+line.pause+' 秒'].filter(Boolean).join(' · ')+'</p>':'')+'</section>'+
  '<section>'+(actor?field('角色情绪','<div class="moods">'+moods+'</div>'):'')+
  field('镜头景别','<div class="seg">'+Object.entries(shots).map(([k,v])=>btn('shot',v,'',k===line.shot?'picked':'','data-value="'+k+'"')).join('')+'</div>')+
  '<div class="row">'+field('动作',controls('motion',motions))+field('时长（秒）','<input type="number" min="0.1" max="900" step=".1" data-field="duration" value="'+line.duration+'">')+'</div>'+
  (listeners.length?field('听者反应 · <bdi style="overflow-wrap:anywhere">'+listenerName+'</bdi>',controls('reaction',{'':'沿用上次发言表情',...emotions})):'')+
  '</section><section id="voice">'+voicePanel(line)+'</section>'+
  '<section class="tools">'+btn('earlier','上移','up')+btn('later','下移','down')+btn('duplicate','','copy','','title="复制"')+btn('delete','','trash','','title="删除本句"')+'</section>'
}
function showLock(line){
  $('#lock').innerHTML=icon(line.locked?'lock':'unlock')+(line.locked?'已锁定':'未锁定')
  $('#lock').title='锁定后，自动分镜会跳过本句'
  $('#lock').classList.toggle('lit',!!line.locked)
}
function voicePanel(line){
  return '<div class="who"><b>逐句配音</b><div class="grow"></div><small>'+(line.audio?line.audioDuration.toFixed(2)+' 秒':'暂无配音')+'</small></div>'+
  (line.audio?'<div class="voice">'+btn('listen','试听','play')+btn('removeAudio','移除','x')+'</div>':'')+
  '<div class="row">'+btn('audio',line.audio?'替换音频':'导入音频','audio','secondary')+btn('tts','AnimaVN','spark','secondary')+'</div>'
}
function renderTracks(){
  $('#count').textContent=tl.entries.length+' 个镜头'
  $('#total').textContent='/ '+timecode(tl.duration,false)
  const width=tl.duration*zoom
  const rulerStep=zoom<11?10:zoom<40?5:2
  let ticks=''
  for(let i=0;i<tl.duration;i+=rulerStep)ticks+='<small style="left:'+i*zoom+'px">'+timecode(i,false)+'</small>'
  $('#timeline').style.width=width+'px'
  $('#timeline').innerHTML='<div id="ruler" style="background-size:'+zoom+'px 5px">'+ticks+'</div>'+
    tl.entries.map(({line,actor,start,scene},i)=>{
      const file=picture(actor,line.emotion)||scene.bg
      return '<div title="'+esc(line.text)+'" class="clip '+(i===selected?'on':'')+'" style="left:'+start*zoom+'px;width:'+line.duration*zoom+'px;--tone:'+(actor?.color||'#a9b9d6')+'">'+
      '<div class="video">'+(file?'<img src="'+media(file)+'" alt="">':'')+'<span>'+esc(actor?.name||'旁白')+'</span></div><div class="audio" style="width:'+Math.min(100,100*line.audioDuration/line.duration)+'%">'+(line.audio?icon('audio')+line.audioDuration.toFixed(1)+'s':'')+'</div></div>'
    }).join('')+'<div id="cursor"></div>'
}
function pause(){
  cancelAnimationFrame(animation)
  playing=false
  sound.pause()
  $('#play').innerHTML=icon('play')
}
function cue(){
  sound.pause()
  const {start,line}=current()
  if(!line.audio||now-start>=line.audioDuration)return
  sound.src=media(line.audio)
  sound.currentTime=Math.max(0,now-start)
  sound.play().catch(e=>{if(e.name!=='AbortError')toast('配音无法播放')})
}
function seek(t){
  now=Math.min(tl.duration,Math.max(0,t))
  const i=indexAt(tl,now)
  if(selected!==i){
    selected=i
    if(leftTab==='script'){
      $('#script .line.active')?.classList.remove('active')
      const row=$('#script .line[data-idx="'+i+'"]')
      row.classList.add('active')
      row.scrollIntoView({block:'nearest'})
    }
    renderRight()
    $('#timeline .clip.on')?.classList.remove('on')
    $('#timeline').getElementsByClassName('clip')[i].classList.add('on')
    prepare()
    if(playing)cue()
  }
  draw()
}
function jump(i){
  pause()
  seek(tl.entries[Math.min(Math.max(0,i),tl.entries.length-1)].start)
}
function tick(stamp){
  if(!playing)return
  seek(Math.max(0,(stamp-clock)/1000))
  if(now>=tl.duration)pause()
  else animation=requestAnimationFrame(tick)
}
function play(){
  if(playing)return pause()
  if(now>=tl.duration)seek(0)
  playing=true;clock=performance.now()-now*1000
  $('#play').innerHTML=icon('pause')
  cue();animation=requestAnimationFrame(tick)
}
function emptyLine(who=''){
  return {id:uid(),speaker:who,text:'',emotion:'neutral',motion:'none',shot:'medium',duration:2.5,reaction:'',audio:'',audioDuration:0,locked:false}
}
function edit(field,value,coalesce=false){
  const l=current().line
  if(field==='duration'){
    value=Number(value)
    if(!Number.isFinite(value)||value<.1||value>900){renderRight();return toast('请填写 0.1 到 900 秒')}
  }
  if(l[field]===value)return
  if(!coalesce)mark()
  const unbind=['text','speaker'].includes(field)&&!!l.audio
  if(unbind){
    l.audio='';l.audioDuration=0;toast('台词或说话人改变，已解除旧配音。可撤销恢复。')
    $('#voice').innerHTML=voicePanel(l)
  }
  l[field]=value
  $('#undo').disabled=false;$('#redo').disabled=true
  if(field==='text'){
    // Entries reference the live line. Editing a subtitle does not change
    // the cast, timing or assets of this or any other shot.
    const row=$('#script .line.active'),clip=$('#timeline .clip.on')
    now=current().start
    if(row)row.querySelector('.copy').textContent=value||'（空台词）'
    clip.title=value
    if(unbind){
      row?.querySelector('.who svg')?.remove()
      const track=clip.querySelector('.audio')
      track.style.width='0'
      track.replaceChildren()
    }
    draw()
    return schedule()
  }
  if(['motion','duration','shot','reaction','emotion'].includes(field))l.locked=true
  if(field==='emotion')l.emotionHint=value
  tl=prepareStage(project)
  now=current().start
  renderLeft();renderTracks();prepare();schedule()
  if(field!=='duration')renderRight()
  else showLock(l)
}
async function projects(){
  const entries=await api('projects')
  modal('工程管理',field('当前工程名称',input('rename',project.title,'maxlength="100"'))+
  '<div class="row">'+btn('rename','重命名','edit','secondary')+btn('fork','另存副本','copy','secondary')+
  btn('new','新建空白','plus','primary')+'</div><div class="files">'+entries.map(p=>btn('open',esc(p.title)+'<div class="grow"></div><small>'+p.lines+' 句</small>','folder',p.id===project.id?'lit':'','data-value="'+p.id+'"')).join('')+'</div>')
}
function importDialog(){
  modal('导入剧本','<details><summary>从点子开始 · 交给 AI 编剧</summary><p>填一个点子，复制含当前人设的提示词给你的 AI 助手，将返回的剧本粘贴到下方。也可直接让配置好的 MCP 代理创建工程。</p>'+
  '<div class="row">'+input('idea','','placeholder="例如，时间停在最后一班车进站前"')+btn('prompt','复制提示词','copy','secondary')+'</div></details>'+
  field('新工程名称',input('newTitle','未命名短片','maxlength="100"'))+
  field('每行一句，# 开头可新建场次','<textarea id="scriptText" rows="9" placeholder="# 车站&#10;小满（惊讶）：我们又回来了？！&#10;你：对，这已经是第七次了。&#10;旁白：列车驶入站台。"></textarea>')+
  '<div class="row">'+btn('txt','打开 TXT','folder','secondary')+btn('external','Kaibun / 283 JSON','layers','secondary')+'</div>'+
  '<label class="checkbox"><input type="checkbox" id="reuse" checked>沿用当前角色、背景和记忆</label><p>会新建工程并保留原工程。导入外部 JSON 时会先预览转换结果。</p>',btn('ingest','创建分镜','wand','primary'))
}
async function create(p){
  await save()
  openProject(await api('projects',{...p,id:uid(),revision:undefined}))
}
async function ingest(){
  const script=$('#scriptText').value.trim()
  const reuse=$('#reuse').checked
  const p=parseScript(script,reuse?project.actors:[])
  if(reuse){p.narratorVoiceId=project.narratorVoiceId;p.memories=project.memories}
  p.scenes=p.scenes.filter(s=>s.lines.length)
  if(!p.scenes.length)throw new Error('请先输入台词')
  if(reuse)p.scenes.forEach((s,i)=>{
    const ref=project.scenes.find(a=>a.title===s.title)||project.scenes[i]||current().scene
    s.bg=ref.bg;s.backdrop=ref.backdrop
  })
  p.title=$('#newTitle').value.trim()||'未命名短片'
  await create(p)
  toast('已创建 '+tl.entries.length+' 个镜头')
}
function actorDialog(idx){
  const a=draft=structuredClone(project.actors[idx]||{id:uid(),name:'',description:'',color:'#b9adff',sprites:{}})
  modal('角色与差分','<div class="row">'+field('角色名',input('actorName',a.name,'maxlength="48"'))+field('字幕色',input('color',a.color,'type="color"'))+'</div>'+
  field('人物设定 · 用于 AI 编剧和导演','<textarea id="description" rows="2" maxlength="4000">'+esc(a.description)+'</textarea>')+
  '<div class="row">'+[['scale','高度倍数',1.42,.3,5,.01],['offsetX','水平位移',0,-1500,1500,1],['offsetY','垂直位移',0,-1500,1500,1]].map(([k,label,v,min,max,step])=>field(label,input(k,a[k]??v,'type="number" min="'+min+'" max="'+max+'" step="'+step+'"'))).join('')+'</div>'+
  '<div id="sprites"></div><p>点表情格绑定透明立绘。空白表情会沿用平静或第一张可用立绘。水平和垂直位移以 1920 × 1080 为基准。</p>',
  (project.actors[idx]?btn('dropActor','删除角色','trash'):'')+'<div class="grow"></div>'+btn('saveActor','保存角色','check','primary'))
  spriteFields()
}
function spriteFields(){
  $('#sprites').innerHTML=Object.entries(emotions).map(([k,v])=>{
    const file=draft.sprites[k]
    return '<div>'+btn('sprite',(file?'<img src="'+media(file)+'" alt="">':icon('plus'))+v,'','','data-value="'+k+'"')+
    (file?btn('clearSprite','','x','','data-value="'+k+'" title="解除绑定"'):'')+'</div>'
  }).join('')
}
function saveActor(){
  const name=$('#actorName').value.trim()
  if(!name||name==='旁白'||project.actors.some(a=>a.name===name&&a.id!==draft.id))throw new Error('请输入唯一的角色名')
  for(const k of ['scale','offsetX','offsetY']){
    const el=$('#'+k)
    if(!el.value||!el.checkValidity())throw new Error('请检查立绘比例和位移')
    draft[k]=+el.value
  }
  Object.assign(draft,{name,color:$('#color').value,description:$('#description').value})
  change(()=>{
    const i=project.actors.findIndex(a=>a.id===draft.id)
    if(i===-1)project.actors.push(draft)
    else project.actors[i]=draft
  })
  dialog.close()
}
function sceneDialog(){
  draft=structuredClone(current().scene)
  const files=[...new Set(project.scenes.map(s=>s.bg).filter(Boolean))]
  modal('场次设置',field('场次名称',input('sceneTitle',draft.title,'maxlength="150"'))+
    '<div id="backdrops">'+files.map(f=>btn('bg','<img src="'+media(f)+'" alt="">','','','data-value="'+f+'"')).join('')+
    btn('bg','纯色','','','data-value=""')+btn('bg','日落车站','','','data-value="sunset"')+btn('uploadBg','上传','plus')+'</div><div id="bgPreview"></div>',btn('saveScene','保存场次','check','primary'))
  previewBg()
}
function previewBg(){
  $('#bgPreview').innerHTML=draft.bg?'<img src="'+media(draft.bg)+'" alt="场景预览">':draft.backdrop==='sunset'?'已选日落车站':'已选纯色'
}
function pick(accept,callback){
  const file=document.createElement('input');file.type='file';file.accept=accept
  file.onchange=()=>{if(file.files[0])callback(file.files[0]).catch(fail)}
  file.click()
}
async function upload(file,kind){
  if(file.size>40*1024*1024)throw new Error('单个文件上限 40 MB')
  if(kind==='image'){
    const bitmap=await createImageBitmap(file)
    bitmap.close()
  }
  const response=await fetch('/api/upload?kind='+kind,{method:'POST',body:file})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error)
  return result.name
}
async function bindVoice(file,ref){
  const audio=new Audio(media(file))
  await new Promise((resolve,reject)=>{
    audio.onloadedmetadata=resolve
    audio.onerror=()=>reject(new Error('浏览器无法解码这段配音，请用 WAV'))
  })
  if(ref!==current().line)throw new Error('当前台词已改变，请重新选择')
  change(()=>bindRecording(ref,{name:file,audioDuration:audio.duration}))
}
function syncProject(latest,batch){
  const {line,scene,lineIndex}=current()
  if(latest.revision!==batch?.revision){undo=[];redo=[]}
  else if(latest.revision!==project.revision)mark()
  project=latest
  const lines=project.scenes.flatMap(s=>s.lines)
  selected=lines.findIndex(l=>l.id===line.id)
  if(selected<0){
    const sameScene=project.scenes.find(s=>s.id===scene.id)
    if(sameScene?.lines.length)selected=lines.indexOf(sameScene.lines[Math.min(lineIndex,sameScene.lines.length-1)])
  }
  refresh()
  status('已保存')
}
async function openPanel(action){
  const prior=project
  await save()
  if(project!==prior||dirty||writing||dialog.open)return
  const revision=prior.revision
  const [latest,active]=await Promise.all([api('projects/'+prior.id),action==='author'?null:api('jobs/current')])
  // A local save can finish while we wait for the GET. Its revision wins.
  if(project!==prior||project.revision!==revision||dirty||writing||dialog.open)return
  if(latest.revision!==project.revision)syncProject(latest)
  if(action==='author')return authorDialog()
  if(active?.kind==='dub'&&active.projectId===project.id)return voices(false,active)
  if(action==='export')return exportDialog()
  return voices(action==='tts')
}
function authorDialog(){
  const {scene,line}=current()
  return showAuthor({project,scene,currentLineId:line.id,api,modal,esc,pick,
    apply(result,mode){
      if(mode==='write')return openProject(result)
      syncProject(result,{revision:result.revision})
      dialog.close()
      toast('演出已更新，可撤销')
    },
    async saveMemories(memories){
      change(()=>project.memories=memories)
      await save()
      dialog.close()
      toast('已保存 '+memories.length+' 条剧情记忆')
    }
  })
}
function voices(single=false,running){
  return showVoices({project,entry:current(),single,running,api,modal,esc,avatar,
    async saveAssignments(assignments){
      const changed=(project.narratorVoiceId||'')!==assignments.get('')||
        project.actors.some(a=>(a.voiceId||'')!==assignments.get(a.id))
      if(changed)change(()=>{project=assignVoices(project,assignments)})
      await save()
      return project
    },
    applyBatch:syncProject,
    rememberExport(result){job=result},
    applySingle(line,clip){
      if(line!==current().line)throw new Error('当前台词已改变，请重新选择')
      change(()=>bindRecording(line,clip))
    }
  })
}
function exportDialog(){
  const issues=audit(project)
  modal('导出作品',field('格式','<select id="format">'+options({mp4:'MP4 视频 · H.264 + AAC',srt:'SRT 字幕 · 含说话人',zip:'AnimaVN 导入包 · ZIP'},'mp4')+'</select>')+
  '<div class="row" id="movie">'+field('分辨率','<select id="height"><option value="720">1280 × 720</option><option value="1080">1920 × 1080</option></select>')+
  field('帧率','<select id="fps"><option>24</option><option>30</option></select>')+'</div>'+
  '<p id="detail">视频始终包含字幕与已绑定配音。未配音的台词保留静音。</p><p>'+tl.entries.length+' 个镜头　'+timecode(tl.duration)+'　'+tl.entries.filter(e=>e.line.audio).length+' 句有声</p>'+
  issues.slice(0,8).map(i=>btn('issue','第 '+(tl.entries.findIndex(e=>e.line.id===i.lineId)+1)+' 句 · '+esc(i.message),'','warning','data-value="'+esc(i.lineId)+'"')).join('')+'<div id="progress"></div>',
  btn('start','开始导出','export','primary',issues.some(i=>i.level==='error')?'disabled':''))
  if(job&&(job.projectId===project.id||job.status==='running'))showJob()
}
function showJob(){
  if(!$('#progress')||!dialog.open)return
  const running=job.status==='running'
  $('#progress').innerHTML=running?'<progress max="1" value="'+job.progress+'"></progress> '+Math.round(100*job.progress)+'% '+btn('cancel','取消任务'):
    job.error?esc(job.error):'<a download href="'+esc(job.url)+'">下载上次导出 · '+job.url.split('.').at(-1).toUpperCase()+'</a>'
  $('#dialog [data-act=start]').disabled=running||audit(project).some(i=>i.level==='error')
}
async function startExport(){
  $('#dialog [data-act=start]').disabled=true
  await save()
  job=await api('export',{project,format:$('#format').value,height:+$('#height').value,fps:+$('#fps').value})
  showJob()
  while(job.status==='running'){
    await new Promise(r=>setTimeout(r,600))
    job=await api('jobs/'+job.id)
    showJob()
  }
  toast(job.error||'导出完成，打开导出面板即可下载')
}
function addLine(action){
  const {line,scene,lineIndex,sceneIndex}=current()
  change(()=>{
    if(action==='addScene'){
      selected+=scene.lines.length-lineIndex
      project.scenes.splice(sceneIndex+1,0,{id:uid(),title:'新的场次',bg:scene.bg,backdrop:scene.backdrop,lines:[emptyLine(line.speaker)]})
    }else{
      selected++
      scene.lines.splice(lineIndex+1,0,action==='duplicate'?{...line,id:uid()}:emptyLine(line.speaker))
    }
  })
  if(action==='addScene')sceneDialog()
  else $('#inspector textarea').focus()
}
async function act(el){
  const a=el.dataset.act,v=el.dataset.value,i=Number(el.dataset.idx)
  const {line,scene,lineIndex}=current()
  if(!['play','mute','captions','full','zoomin','zoomout'].includes(a))pause()
  switch(a){
    case 'play':return play()
    case 'prev':return jump(selected-1)
    case 'next':return jump(selected+1)
    case 'mute':sound.muted=!sound.muted;el.innerHTML=icon(sound.muted?'mute':'volume');return
    case 'captions':captions=!captions;el.classList.toggle('off',!captions);return draw()
    case 'full':return document.fullscreenElement?document.exitFullscreen():$('#monitor').requestFullscreen()
    case 'select':return jump(i)
    case 'zoomin':case 'zoomout':$('#zoom').value=zoom+(a==='zoomin'?5:-5);return zoomChange()
    case 'undo':return historyMove(undo,redo)
    case 'redo':return historyMove(redo,undo)
    case 'script':case 'actors':leftTab=a;return renderLeft()
    case 'direct':change(()=>project=autoDirect(project));return toast('本地分镜完成，已跳过锁定台词')
    case 'add':case 'duplicate':case 'addScene':return addLine(a)
    case 'earlier':case 'later':{
      const offset=a==='earlier'?-1:1
      if(!scene.lines[lineIndex+offset])return toast('已经到场次边界')
      return change(()=>{scene.lines.splice(lineIndex,1);scene.lines.splice(lineIndex+offset,0,line);selected+=offset})
    }
    case 'delete':
      if(tl.entries.length===1)return toast('工程至少需要一句台词')
      return change(()=>{scene.lines.splice(lineIndex,1);project.scenes=project.scenes.filter(s=>s.lines.length)})
    case 'lock':return change(()=>line.locked=!line.locked)
    case 'shot':case 'emotion':return edit(a,v)
    case 'projects':return projects()
    case 'new':return create({title:'未命名短片',actors:[],scenes:[{id:uid(),title:'第一幕',bg:'',lines:[emptyLine()]}]})
    case 'fork':{
      const title=($('#rename').value.trim()||project.title).slice(0,95)+' · 副本'
      const copy=await api('projects',{...project,title,id:uid(),revision:undefined})
      clearTimeout(timer)
      return openProject(copy)
    }
    case 'rename':if(!$('#rename').value.trim())return;change(()=>project.title=$('#rename').value.trim());return dialog.close()
    case 'open':await save();return openProject(await api('projects/'+v))
    case 'import':return importDialog()
    case 'external':return pick('.json',async file=>showImport({file,project,modal,esc,create,toast}))
    case 'txt':return pick('.txt,.md',async f=>$('#scriptText').value=await f.text())
    case 'ingest':return ingest()
    case 'prompt':await navigator.clipboard.writeText(scriptPrompt(project,$('#idea').value));el.textContent='已复制';return
    case 'actor':return actorDialog(i)
    case 'sprite':case 'uploadBg':return pick('image/png,image/webp,image/jpeg',async file=>{
      const target=draft
      const name=await upload(file,'image')
      if(target!==draft||!dialog.open)return
      if(a==='sprite'){draft.sprites[v]=name;spriteFields()}
      else{draft.bg=name;draft.backdrop='';previewBg()}
    })
    case 'clearSprite':delete draft.sprites[v];return spriteFields()
    case 'saveActor':return saveActor()
    case 'dropActor':
      if(tl.entries.some(e=>e.line.speaker===draft.id))throw new Error('仍有台词使用该角色')
      change(()=>project.actors=project.actors.filter(actor=>actor.id!==draft.id));return dialog.close()
    case 'scene':if(Number.isFinite(i))jump(i);return sceneDialog()
    case 'bg':draft.bg=v==='sunset'?'':v;draft.backdrop=v==='sunset'?v:'';return previewBg()
    case 'saveScene':change(()=>{scene.bg=draft.bg;scene.backdrop=draft.backdrop;scene.title=$('#sceneTitle').value.trim()||'未命名场次'});return dialog.close()
    case 'audio':return pick('audio/*',async f=>bindVoice(await upload(f,'audio'),line))
    case 'removeAudio':return change(()=>{line.audio='';line.audioDuration=0})
    case 'listen':sound.src=media(line.audio);return sound.play()
    case 'author':case 'tts':case 'dub':case 'export':return openPanel(a)
    case 'issue':dialog.close();return jump(tl.entries.findIndex(e=>e.line.id===v))
    case 'start':try{await startExport()}catch(e){el.disabled=false;throw e}return
    case 'cancel':return api('cancel',{id:job.id})
    case 'close':return dialog.close()
  }
}
function zoomChange(){
  zoom=Number($('#zoom').value)
  renderTracks();draw()
}
$('#zoom').oninput=zoomChange
$('#timeline').onpointerdown=e=>{
  pause()
  $('#timeline').setPointerCapture(e.pointerId)
  seek((e.clientX-$('#timeline').getBoundingClientRect().left)/zoom)
}
$('#timeline').onpointermove=e=>{
  if($('#timeline').hasPointerCapture(e.pointerId))seek((e.clientX-$('#timeline').getBoundingClientRect().left)/zoom)
}
document.addEventListener('input',e=>{
  if(e.target.dataset.field!=='text')return
  edit('text',e.target.value,e.target.dataset.coalesce==='yes')
  e.target.dataset.coalesce='yes'
})
document.addEventListener('focusout',e=>{
  if(e.target.dataset.field==='text')delete e.target.dataset.coalesce
})
document.addEventListener('change',e=>{
  const key=e.target.dataset.field
  if(key)edit(key,e.target.value)
  if(e.target.id==='format'){
    $('#movie').hidden=e.target.value!=='mp4'
    $('#detail').textContent={mp4:'视频始终包含字幕与已绑定配音。未配音的台词保留静音。',zip:'需安装 AnimaVN。导入包保留背景、单人立绘和对话，不含镜头、双人同屏和音频。',srt:'按镜头起止时间生成含说话人的 UTF-8 字幕。'}[e.target.value]
  }
})
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]')
  if(el&&project)act(el).catch(fail)
  if(e.target.dataset.page)document.body.dataset.page=e.target.dataset.page
})
canvas.onclick=()=>play()
document.addEventListener('keydown',e=>{
  if(!project||dialog.open||e.target.matches('input,textarea,select'))return
  const action=e.ctrlKey?({z:'undo',y:'redo'})[e.key]:({ArrowLeft:'prev',ArrowRight:'next',' ':'play'})[e.key]
  if(action){e.preventDefault();act({dataset:{act:action}}).catch(fail)}
})
window.onbeforeunload=e=>{if(dirty||writing){e.preventDefault();e.returnValue=''}}
document.body.dataset.page='center'
try{
  const list=await api('projects')
  let id
  try{id=localStorage.getItem('star-project')}catch{/* Use the most recent project. */}
  const active=await api('jobs/current')
  openProject(await api('projects/'+(list.some(p=>p.id===id)?id:list[0].id)))
  if(active?.kind==='dub'&&active.projectId===project.id)voices(false,active)
}catch(e){status('工程打开失败');fail(e)}
