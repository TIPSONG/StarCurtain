import { importKaibun } from './kaibun.mjs'
import { import283 } from './studio283.mjs'
import { importEidolon } from './recall.mjs'
import { draftInput, DraftConflict, openDraft } from './drafts.mjs'
import { emotions, motions, shots } from './shared.mjs'
import { icon } from './icons.mjs'
import { prepareStage } from './stage.mjs'
import { cueText, selectedPreview } from './screening.mjs'
import { showReview } from './review-panel.mjs'
import { lineBrowser } from './author-lines.mjs'

const dialog = document.querySelector('dialog')
const $ = selector => dialog.querySelector(selector)
const button = (id, label, css='secondary') => '<button id="'+id+'" class="'+css+'">'+label+'</button>'
const errorBox = '<p class="dub-error" id="author-error" role="alert" hidden></p>'
const message = text => {
  if (!$('#author-error')) return
  $('#author-error').hidden = !text
  $('#author-error').textContent = text
}
async function readJson(file) {
  if (file.size > 20*1024*1024) throw new Error('JSON 文件请控制在 20 MB 以内')
  try { return JSON.parse(await file.text()) }
  catch { throw new Error('请选择有效的 UTF-8 JSON 文件') }
}
function review(project, esc, sceneId) {
  const actors = new Map(project.actors.map(a => [a.id, a.name]))
  return '<div class="script-review">' + project.scenes.filter(s=>!sceneId||sceneId===s.id).map(s=>
    '<h4>'+esc(s.title)+'</h4>'+s.lines.map(l=>
      '<article><b>'+esc(actors.get(l.speaker)||'旁白')+'</b>　'+esc(l.text)+
      '<small>'+[l.locked?'已锁定':'',emotions[l.emotion],shots[l.shot],motions[l.motion],
        l.reaction && '听者'+emotions[l.reaction], l.pause!=null && '停顿 '+l.pause+' 秒'].filter(Boolean).join(' · ')+'</small>'+
      (l.direction?'<p>'+esc(l.direction)+'</p>':'')+'</article>').join('')).join('')+'</div>'
}

export async function showImport({ file, project, modal, esc, create, toast }) {
  const source = $('#reuse')
  const reuse = source?.checked
  const input = await readJson(file)
  if (!dialog.open || !source?.isConnected) return
  if (input?.memories) throw new Error('请在「AI 创作 → 剧情记忆」中导入 Eidolon 的 data.json')
  const sc = Array.isArray(input) || ['scproj','scpack'].includes(input?.format)
  const {warnings, ...p} = (sc ? import283 : importKaibun)(input, reuse ? project.actors : [])
  if (reuse) {
    p.narratorVoiceId = project.narratorVoiceId
    p.memories = project.memories
    p.scenes.forEach((s,i) => {
      const ref = project.scenes.find(r=>r.title===s.title) || project.scenes[i] || project.scenes[0]
      s.bg = ref.bg
      s.backdrop = ref.backdrop
    })
  }
  modal('导入预览 · '+(sc?'283 Studio':'Kaibun-SC'),
    '<b>'+esc(p.title)+'</b>'+review(p,esc)+'<p class="dub-notice">'+warnings.map(esc).join('<br>')+'</p>'+errorBox,
    '<small>'+p.scenes.length+' 场 · '+p.scenes.reduce((n,s)=>n+s.lines.length,0)+' 句</small><div class="grow"></div>'+button('create-json','新建工程','primary'))
  $('#create-json').onclick = async e => {
    const el = e.currentTarget
    el.disabled = true
    try { await create(p); toast('已导入 '+p.title) }
    catch (err) {
      if (dialog.open && el.isConnected) { message(err.message); el.disabled=false }
      else toast(err.message)
    }
  }
}

export async function showAuthor({project, scene, currentLineId, api, modal, esc, pick, apply, saveMemories}) {
  const controller = new AbortController()
  const { signal } = controller
  const title = 'AI 创作'
  let config, configError, input, step, request, mode, storage, storageError, saving = false
  let selectable = scene.lines.filter(l=>!l.locked).length
  let choosing = false, chosen = new Set()
  const reviewState = {}
  const ideas = {write:'',direct:''}
  const actorNames = new Map(project.actors.map(a=>[a.id,a.name]))
  const count = project.scenes.filter(s=>s.lines.some(l=>!l.locked)).length
  const labels = { write:'点子编剧', direct:'本场导演', directAll:'全片导演' }
  const total = () => step.total || (mode==='write'?input.count+1:mode==='directAll'?count:1)
  const memoryRows = () => $('#memories').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
  const storageNotice = () => storageError ? '<p class="dub-error" role="alert" id="storage-error">'+storageError+'</p>' : ''
  const exclusive = action => storage ? storage.run(action) : action()
  const name = project.actors.some(a=>a.name==='制作人') && !project.actors.some(a=>a.name==='你') ? '制作人' : '你'
  const memoryCount = project.memories?.length || 0
  function dismiss(e) { if (saving) e.preventDefault() }
  dialog.addEventListener('cancel', dismiss, {signal})
  dialog.addEventListener('keydown', e=>{
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase()!=='f') return
    const search = $('.author-filters input')
    if (!search?.getClientRects().length || search.disabled) return
    e.preventDefault()
    search.focus()
    search.select()
  }, {signal})
  dialog.addEventListener('close', () => { controller.abort(); request?.abort() }, {once:true})
  try { storage = openDraft(project.id) }
  catch { storageError = '浏览器存储不可用。关闭或刷新后会失去本次进度。' }
  const configReady = api('author',undefined,signal).then(result=>{ config=result },err=>{
    config = {configured:false}
    configError = err.message
  })
  if (storage?.initial) offerDraft()
  else form()
  await configReady
  if (!signal.aborted && $('#author-mode') && !saving) switchMode(mode)

  function download(data) {
    const a = document.createElement('a')
    a.download = 'starcurtain-draft-'+project.id+'.json'
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  function offerDraft() {
    const {input:prior,savedAt,broken} = storage.initial
    const stale = prior?.revision!==project.revision
    const info = broken ? '<p class="dub-error">本地草稿格式异常，请放弃后重新开始。</p>' :
      '<div class="step-name"><small>'+esc(new Date(savedAt).toLocaleString())+'</small><b>'+
      labels[prior.mode]+' · 已完成 '+prior.replies.length+' 步</b></div>'+
      (prior.idea?'<p class="direction">'+esc(prior.idea)+'</p>':'')+
      '<p class="dub-notice">'+(stale?'工程已变更，不能套用旧草稿。可以先下载备份。':
      '恢复只会检查进度，不会调用模型。'+(prior.useMemories?'此草稿已启用记忆检索。':''))+'</p>'+
      button('download-draft','下载草稿 JSON')
    modal('AI 创作 · 本地草稿',info+errorBox,
      button('discard-draft','放弃草稿')+button('resume-draft','恢复草稿','primary'))
    if (!broken) $('#download-draft').onclick = () => download(prior)
    $('#resume-draft').disabled = stale
    $('#resume-draft').onclick = async () => {
      if (stale) return
      busy(true)
      try {
        storage.check()
        input = prior
        mode = input.mode
        const {acceptLineIds, ...request} = input
        step = await api('author',request,signal)
        await configReady
        storage.check()
      } catch(err) { if (!signal.aborted) message(err.message); return }
      finally { if (!signal.aborted) busy(false) }
      if (signal.aborted) return
      if (step.project) return preview()
      modal('继续创作 · '+labels[mode],heading()+
        '<p class="dub-notice">'+esc(serviceInfo(total()-input.replies.length,input.useMemories))+'</p>'+errorBox,
        button('resume-manual','使用自己的助手',config.configured?'secondary':'primary')+
        (config.configured?button('resume-model','继续生成','primary'):''))
      $('#resume-manual').onclick = manual
      if (config.configured) $('#resume-model').onclick = run
    }
    $('#discard-draft').onclick = () => {
      modal('放弃本地草稿','<p>已保存的创作步骤将从此浏览器删除。工程内容保持不变。</p>'+errorBox,
        button('keep-draft','保留草稿')+button('confirm-discard','确认放弃','primary'))
      $('#keep-draft').onclick = offerDraft
      $('#confirm-discard').onclick = async () => {
        busy(true)
        try { await storage.clear() }
        catch(err) { message(err.message); return }
        finally { busy(false) }
        form()
      }
    }
  }
  async function checkpoint() {
    if (!storage) return
    try {
      await storage.save(input)
      storageError = ''
    } catch (err) {
      if (err instanceof DraftConflict) throw err
      storageError = '浏览器存储空间不足或不可用，本次进度尚未保存。请在关闭或刷新前下载草稿。'
    }
  }
  function conflict(err) {
    const pendingReply = $('#reply')?.value
    modal('请检查其他页面','<p class="dub-error">'+esc(err.message)+'</p>'+
      (pendingReply ? '<label><span>本页的回复已保留，尚未写入工程。可复制到最新草稿核对。</span><textarea rows="6" readonly id="pending-reply">'+esc(pendingReply)+'</textarea></label>':''),
      button('download-draft','下载本页进度'))
    $('#download-draft').onclick = () => download({...draftInput(input),...(pendingReply && {pendingReply})})
  }
  function backup() {
    if (!storageError) return
    $('#storage-error').insertAdjacentHTML('afterend',button('download-draft','下载本页进度'))
    $('#download-draft').onclick = () => download(draftInput(input))
  }

  function listChoices(focus) {
    const eligible = new Set(scene.lines.filter(l=>!l.locked).map(l=>l.id))
    selectable = eligible.size
    chosen = new Set(eligible.has(focus)?[focus]:[])
    const host = $('#line-picker')
    host.innerHTML = '<div class="who"><b aria-live="polite" id="chosen-count"></b><span class="grow"></span>'+
      button('all-lines','全选可排句','')+button('clear-lines','清空','')+'</div><div class="pick-lines"></div>'
    lineBrowser({
      host:$('.pick-lines'), selected:chosen, eligible, initial:focus,
      all:$('#all-lines'), clear:$('#clear-lines'), onChange:()=>switchMode('direct'),
      entries:scene.lines.map((line,lineIndex)=>({line,lineIndex,scene,actor:{name:actorNames.get(line.speaker)}})),
      row:({line,lineIndex,actor})=>
        '<label class="pick-line"><input type="checkbox" value="'+esc(line.id)+'" '+
        (chosen.has(line.id)?'checked ':'')+(line.locked?'disabled':'')+'>'+
        '<span>'+(lineIndex+1)+'</span><div><b>'+esc(actor.name||'旁白')+
        (line.locked?' · 已锁定':'')+'</b>　'+esc(line.text)+'</div></label>',
    })
  }
  function chooseLines() {
    choosing = true
    if (!$('#chosen-count')) listChoices(currentLineId)
    switchMode('direct')
    $('#line-picker input:checked')?.scrollIntoView({block:'nearest'})
  }
  async function inspectSaved() {
    if (mode==='memory' && $('#memories').value!==(project.memories||[]).join('\n'))
      return message('记忆有改动。请先保存，或关闭面板放弃改动。')
    await configReady
    if(signal.aborted || !$('#story-form')) return
    showReview({dialog,modal,esc,api,project,sceneId:scene.id,config,signal,state:reviewState,
      base:{id:project.id,revision:project.revision,standIn:$('#stand-in').value.trim()||name},
      onLine({id,suggestion}){
        scene = project.scenes.find(s=>s.lines.some(l=>l.id===id))
        listChoices(id)
        chooseLines()
        const field = $('#author-idea')
        const next = [field.value,suggestion].filter(Boolean).join('\n')
        if (next.length<=field.maxLength) field.value=next
        else message('导演要求已满，保留原文。审片建议为「'+suggestion+'」')
        updateTask()
      }})
  }

  function form() {
    modal(title,
      '<div class="seg" id="author-mode">'+button('write','点子编剧','picked')+button('direct','演出导演','')+button('inspect','审片','')+button('memory','剧情记忆','')+'</div>'+
      '<section class="author-form" id="story-form">'+
        '<div class="seg" id="direct-scope" hidden>'+button('direct-current','当前场次','picked')+button('direct-lines','只排选句','')+button('direct-all','全片 · '+count+' 场','')+'</div>'+
        '<section id="line-picker" hidden></section>'+
        '<label><span id="idea-label">故事点子</span><textarea id="author-idea" rows="3" maxlength="2000" placeholder="最后一班车已经开走，小满却拿出两张明天的票。"></textarea></label>'+
        '<div class="row"><label><span>用户角色名</span><input id="stand-in" maxlength="36" value="'+esc(name)+'"></label>'+
        '<label id="scene-count"><span>篇幅</span><select id="author-count">'+[1,2,3,4].map(n=>'<option value="'+n+'" '+(n===2?'selected':'')+'>'+n+' 幕</option>').join('')+'</select></label></div>'+
        '<p class="direction" id="author-scope"></p>'+
        '<label class="checkbox" '+(!memoryCount?'hidden':'')+'><input id="use-memory" type="checkbox">从 '+memoryCount+' 条记忆中检索，每步最多引用 6 条</label>'+
        '<details id="assistant"><summary>连接 AI 助手 · CLI / MCP</summary>'+
        '<p>让当前助手完成所有步骤，星幕无需模型密钥。保持工作台运行，将下方任务交给装有星幕插件或能运行命令的本机助手。</p>'+
        '<textarea id="assistant-task" rows="5" aria-label="助手任务" readonly></textarea>'+
        '<div class="row">'+button('copy-task',icon('copy')+'复制任务')+button('copy-url','复制 MCP 地址')+'</div>'+
        '<small id="assistant-url"></small><p>任务只包含创作参数。提交给助手后，它能通过工具读取工程。实际写入前请核对分镜。</p></details>'+
        '<p class="dub-notice" id="author-service">正在读取模型配置…</p>'+
        (storageNotice() || '<small>手动粘贴和模型生成的进度会保存在此浏览器中。</small>')+
      '</section>'+
      '<section class="author-form" id="memory-form" hidden>'+
        '<label><span>每行一条，写下关系、约定或发生过的事</span><textarea rows="7" id="memories" placeholder="小满答应过你，错过末班车就陪你走回家。">'+esc((project.memories||[]).join('\n'))+'</textarea></label>'+
        button('import-memory',icon('folder')+'导入 Eidolon-SC 记忆')+
        '<p>解压导出包，选择 data.json。只提取有效记忆，导入后可在上方核对。最多 500 条，每条 1000 字。勾选检索后，相关片段会交给助手或模型。</p><p id="memory-note"></p>'+
      '</section>'+errorBox,
      button('manual','手动粘贴回复')+button('generate','生成草稿','primary')+button('save-memory','保存记忆','primary'))
    $('#author-mode').onclick = e => {
      if (!e.target.matches('button')) return
      if (e.target.id==='inspect') return inspectSaved()
      switchMode(e.target.id)
    }
    $('#direct-current').onclick = () => { choosing=false; switchMode('direct') }
    $('#direct-lines').onclick = chooseLines
    $('#direct-all').onclick = () => switchMode('directAll')
    $('#author-count').onchange = () => switchMode(mode)
    $('#import-memory').onclick = () => pick('.json', importMemory)
    $('#save-memory').onclick = storeMemories
    $('#generate').onclick = () => start(true)
    $('#manual').onclick = () => start(false)
    $('#story-form').oninput = e=>{ if (!e.target.closest('#line-picker')) updateTask() }
    $('#assistant-url').textContent = location.origin+'/mcp'
    for (const [id,field] of [['copy-task','assistant-task'],['copy-url','assistant-url']]) {
      $('#'+id).onclick = async () => {
        const target = $('#'+field)
        try {
          await navigator.clipboard.writeText(target.value || target.textContent)
          $('#'+id).textContent='已复制'
        } catch { message('复制失败，请手动选中上面的内容。') }
      }
    }
    switchMode('write')
  }
  function params() {
    const idea = $('#author-idea').value.trim()
    return { id:project.id, revision:project.revision, mode, ...(idea && {idea}),
      standIn:$('#stand-in').value.trim(), useMemories:$('#use-memory').checked,
      ...(mode==='direct' && {sceneId:scene.id,...(choosing && {lineIds:[...chosen]})}), ...(mode==='write' && {count:+$('#author-count').value}) }
  }
  function updateTask() {
    const args=params()
    $('#assistant-task').value=[
      '请用星幕 StarCurtain 完成'+(args.lineIds?'选句导演':labels[mode])+'。若有 story-director 技能，请按它排演。调用 studio_author，或在星幕目录运行 node cli.mjs author --stdin，传入以下 JSON。',
      JSON.stringify(args),
      '请你根据每一步的 messages 生成 JSON，依次追加到 replies，沿用原参数继续。先给我看分镜预览，等我确认后再 apply。不要调用外部模型或合成语音。'
    ].join('\n')
    $('#copy-task').textContent='复制任务'
    $('#copy-task').disabled=!args.standIn || (mode==='write' && !args.idea) || $('#manual').disabled
  }
  function serviceInfo(n,recall) {
    if (!config?.configured) return (configError || '未配置模型。')+' 可用上方的助手入口，或手动粘贴每一步的回复。'
    return config.model+' · '+config.host+'。生成将发送人设、创作内容'+(recall?'和相关记忆':'')+'，可能计费。共 '+n+' 次请求。'
  }
  function switchMode(next) {
    if (mode==='memory' && next!==mode && $('#memories').value!==(project.memories||[]).join('\n'))
      return message('记忆有改动。请先保存，或关闭面板放弃改动。')
    const field = $('#author-idea')
    const group = mode => mode==='write'?'write':'direct'
    if (mode && mode!=='memory') ideas[group(mode)] = field.value
    if (next!=='memory' && next!==mode) field.value = ideas[group(next)]
    mode = next
    const memory = next==='memory', all = next==='directAll', direct = all || next==='direct'
    for (const b of $('#author-mode').children) b.classList.toggle('picked',b.id===(all?'direct':next))
    $('#direct-scope').hidden = !direct
    const partial = mode==='direct' && choosing
    $('#line-picker').hidden = !partial
    if (partial) $('#chosen-count').textContent='已选 '+chosen.size+' / '+selectable+' 句'
    for (const b of $('#direct-scope').children) {
      const active = b.id===(all?'direct-all':partial?'direct-lines':'direct-current')
      b.classList.toggle('picked',active)
      b.setAttribute('aria-pressed',String(active))
    }
    $('#story-form').hidden = memory
    $('#memory-form').hidden = !memory
    $('#save-memory').hidden = !memory
    $('#manual').hidden = memory
    $('#generate').hidden = memory || !config?.configured
    $('#manual').className = config?.configured?'secondary':'primary'
    $('#scene-count').hidden = direct
    $('#idea-label').textContent = direct?'导演要求（选填）':'故事点子'
    $('#author-idea').placeholder = direct?'例如，嘴上轻松，其实很怕你离开。让镜头在回答前多停一下。':'最后一班车已经开走，小满却拿出两张明天的票。'
    const selected = all?'全片逐场编排，跳过空场和全锁定场次。':'「'+scene.title+'」可重排 '+selectable+' 句。'
    $('#author-scope').textContent = all && count>20 ? '最多一次编排 20 个有未锁定台词的场次，请改用当前场次。' :
      all && !count ? '全片都没有可重排的台词，请先解锁。' :
      partial ? '仅重排「'+scene.title+'」选句，保留录音。默认参考整场，超长时带选句及前后各至多 3 句。' :
      direct ? selected+'保留台词、已锁定的镜头和原录音。' :
      '先列大纲，再逐幕写台词和演出。沿用当前角色与背景，预览后新建工程。用户角色须与另一角色直接对话，排除百合题材。'
    $('#generate').disabled = $('#manual').disabled = all ? count===0 || count>20 : partial ? !chosen.size : direct && !selectable
    if (!memory) updateTask()
    const service = $('#author-service')
    service.hidden = memory
    if (config?.configured && !service.closest('footer')) $('footer').prepend(service)
    if (config) service.textContent = serviceInfo(all?count:direct?1:+$('#author-count').value+1,$('#use-memory').checked)
    $('#use-memory').onchange = () => switchMode(mode)
    message('')
  }
  function busy(value) {
    saving = value
    for (const b of dialog.querySelectorAll('button,input,select,textarea')) {
      if (value && !b.disabled) { b.dataset.waiting='1'; b.disabled=true }
      if (!value && b.dataset.waiting) { delete b.dataset.waiting; b.disabled=false }
    }
  }
  async function importMemory(file) {
    const result = importEidolon(await readJson(file))
    if (signal.aborted) return
    const merged = [...new Set([...memoryRows(),...result.memories])]
    if (merged.length>500) return message('合并后超过 500 条，请先精简已有记忆')
    $('#memories').value = merged.join('\n')
    $('#memory-note').textContent = '合并后共 '+merged.length+' 条。'+result.warnings.join('。')
    message('')
  }
  async function storeMemories() {
    const rows=memoryRows()
    if (rows.length>500 || rows.some(x=>x.length>1000)) return message('最多 500 条，每条 1000 字')
    busy(true)
    try { await saveMemories(rows) } catch(err) { message(err.message) }
    finally { busy(false) }
  }
  async function start(automatic) {
    input = { id:project.id, revision:project.revision, mode, idea:$('#author-idea').value,
      standIn:$('#stand-in').value.trim(), sceneId:scene.id, count:+$('#author-count').value,
      useMemories:$('#use-memory').checked, replies:[],
      ...(mode==='direct' && choosing && {lineIds:[...chosen]}) }
    busy(true)
    try {
      step = await api('author',input,signal)
      await checkpoint()
    }
    catch (err) { if(!signal.aborted) message(err.message); return }
    finally { if(!signal.aborted) busy(false) }
    if (automatic) run()
    else manual()
  }
  function heading() {
    const n = input.replies.length+1
    return storageNotice()+'<div class="step-name"><small>步骤 '+n+' / '+total()+' · 引用 '+step.memoryCount+' 条记忆</small><b>'+esc(step.label)+'</b></div>'+
      (step.outline?'<div class="outline">'+step.outline.scenes.map((s,i)=>'<p class="'+(i===n-2?'now':'')+'">'+(i+1)+'　'+esc(s.title)+' · '+esc(s.beat)+'</p>').join('')+'</div>':'')
  }
  async function run() {
    request = new AbortController()
    while (!signal.aborted && !step.project) {
      modal(title,heading()+'<p>生成中。停止后可以从当前步骤继续，已发出的请求可能计费。</p>',button('stop','停止生成'))
      backup()
      $('#stop').onclick = () => request.abort()
      try {
        await exclusive(async () => {
          const result = await api('author',{...input,confirm:true},request.signal)
          if (signal.aborted) return
          input.replies.push(result.reply)
          step = result
          await checkpoint()
        })
        if (!step.project) request.signal.throwIfAborted()
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof DraftConflict) return conflict(err)
        modal(title,heading()+'<p class="dub-error">'+esc(request.signal.aborted?'已停止，前面的步骤已保留。':err.message)+'</p>',
          button('switch-manual','改用自己的助手')+button('retry','继续这一步','primary'))
        backup()
        $('#retry').onclick = run
        $('#switch-manual').onclick = manual
        return
      }
    }
    if (!signal.aborted) preview()
  }
  function manual() {
    const content = step.messages.map(m=>m.content).join('\n\n')
    modal(title,heading()+'<details><summary>查看将复制的提示词和资料</summary><textarea rows="5" readonly>'+esc(content)+'</textarea></details>'+
      button('copy-step',icon('copy')+'复制本步提示词')+
      '<label><span>粘贴助手返回的 JSON</span><textarea rows="6" id="reply" placeholder="只粘贴本步骤的结果"></textarea></label>'+errorBox,
      button('accept-reply','检查并继续','primary'))
    backup()
    $('#copy-step').onclick = async e => {
      try { await navigator.clipboard.writeText(content); e.target.closest('button').textContent='已复制' }
      catch { message('请展开上方提示词手动复制') }
    }
    $('#accept-reply').onclick = async () => {
      const reply = $('#reply').value.trim()
      if (!reply) return message('请先粘贴回复')
      busy(true)
      try {
        storage?.check()
        const replies = [...input.replies,reply]
        step = await api('author',{...input,replies},signal)
        input.replies = replies
        await checkpoint()
      } catch (err) {
        if (err instanceof DraftConflict) return conflict(err)
        if (!signal.aborted) message(err.message)
        return
      }
      finally { if(!signal.aborted) busy(false) }
      step.project ? preview() : manual()
    }
  }
  function preview() {
    const write = mode==='write'
    const only = mode==='direct'?input.sceneId:null
    const partial = input.lineIds && new Set(input.lineIds)
    const target = line => !write && !line.locked && (!partial || partial.has(line.id))
    const source = step.project
    const scope = mode==='directAll'?'全片':partial?'选句':'本场'
    const stage = p=>prepareStage(only ? {...p,scenes:p.scenes.filter(s=>s.id===only)} : p).entries
    const before = !write && new Map(stage(project).map(e=>[e.line.id,e]))
    const entries = stage(source)
    const ids = entries.filter(e=>target(e.line)).map(e=>e.line.id)
    const accepted = new Set(input.acceptLineIds || ids)
    const targets = new Set(ids)
    const damaged = [...accepted].some(id=>!targets.has(id))
    if (damaged) {
      accepted.clear()
      input.acceptLineIds=[]
    }
    function row(entry, first) {
      const {line,actor,scene,lineIndex}=entry
      const allow = target(line)
      const prior = allow && before.get(line.id)
      const change = prior?'<small class="before">原　'+esc(cueText(prior))+'</small>'+
        (prior.line.direction && prior.line.direction!==line.direction?'<p class="before">'+esc(prior.line.direction)+'</p>':''):''
      const label = allow?'<input type="checkbox" aria-label="采纳第 '+(lineIndex+1)+' 句" value="'+esc(line.id)+'" '+
        (accepted.has(line.id)?'checked':'')+'>':''
      const prefix=allow?'新　':line.locked?'已锁定 · ':write?'':'保留 · '
      return (first?'<h4>'+esc(scene.title)+'</h4>':'')+
        '<article tabindex="-1" data-shot="'+esc(line.id)+'"><label class="cue-line">'+label+'<div><b>'+
        (lineIndex+1)+' · '+esc(actor?.name||'旁白')+'</b>　'+esc(line.text)+'</div></label>'+change+
        '<small class="proposal">'+prefix+esc(cueText(entry))+'</small>'+
        (line.direction?'<p class="proposal">'+esc(line.direction)+'</p>':'')+'</article>'
    }
    const select = write?'':'<div class="who" id="accept-scope"><b aria-live="polite" id="accepted-count"></b><span class="grow"></span>'+
      button('accept-all','全选','')+button('accept-none','清空','')+'</div>'
    modal('审阅分镜 · '+(write?'新工程':scope+'导演'),
      '<div id="preview-storage" '+(!storageError?'hidden':'')+'>'+storageNotice()+'</div><b>'+esc(source.title)+'</b>'+select+
      '<div class="script-review comparisons"></div>'+
      '<p>请核对表演与直接对话。'+(write?'保留原工程，不自动配音。':'只应用勾选的分镜，其余保持原样。应用后可撤销。')+'</p>'+errorBox,
      button('review-draft','审片')+button('apply-draft',write?'创建新工程':'应用到'+scope,'primary'))
    backup()
    const panel = $('.comparisons')
    if (damaged) message('草稿的采纳记录与当前分镜不符，请重新勾选。')
    const reviewState = {}
    let pending = Promise.resolve(), revision = 0
    const sync = save => {
      if (write) return
      $('#accepted-count').textContent='采纳 '+accepted.size+' / '+ids.length+' 句'
      $('#apply-draft').disabled=$('#review-draft').disabled=!accepted.size
      if (!save) return
      if (accepted.size===ids.length) delete input.acceptLineIds
      else input.acceptLineIds=ids.filter(id=>accepted.has(id))
      // Coalesce rapid changes while a previous save holds the lock. Closing
      // the panel should not drop the last edit waiting in this queue.
      const latest = ++revision
      pending=pending.then(async()=>{
        if (latest!==revision) return
        await checkpoint()
        if (!panel.isConnected || signal.aborted) return
        const notice=$('#preview-storage')
        notice.hidden=!storageError
        notice.innerHTML=storageNotice()
        backup()
      }).catch(err=>{
        if (signal.aborted) return
        if (err instanceof DraftConflict) return conflict(err)
        message(err.message)
      })
    }
    const locate = lineBrowser({
      host:panel, entries, row, initial:partial && ids[0],
      selected:write ? null : accepted, eligible:targets,
      all:$('#accept-all'), clear:$('#accept-none'), onChange:()=>sync(true),
    })
    if (partial) locate(ids[0])
    sync(false)
    $('#review-draft').onclick=async()=>{
      await pending
      if (signal.aborted || !panel.isConnected || (!write && !accepted.size)) return
      showReview({dialog,modal,esc,api,signal,config,state:reviewState,
        project:selectedPreview(source,project,input.acceptLineIds),sceneId:only,
        draft:draftInput(input),base:{id:project.id,revision:project.revision,standIn:input.standIn},
        onLine:({id})=>locate(id)})
    }
    $('#apply-draft').onclick = async () => {
      if (!write && !accepted.size) return
      busy(true)
      try {
        await pending
        if (signal.aborted || !panel.isConnected) return
        await exclusive(async () => {
          const result = await api('author',{...input,apply:true},signal)
          // Never retry a successful apply just because local storage failed.
          try { await storage?.clear() } catch {}
          apply(result.project,mode)
        })
      } catch(err) { if (err instanceof DraftConflict) conflict(err); else message(err.message) }
      finally { if (!signal.aborted) busy(false) }
    }
  }
}
