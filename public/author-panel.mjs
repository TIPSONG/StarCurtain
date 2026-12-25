import { importKaibun } from './kaibun.mjs'
import { import283 } from './studio283.mjs'
import { importEidolon } from './recall.mjs'
import { emotions, motions, shots } from './shared.mjs'
import { icon } from './icons.mjs'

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
  const reuse = $('#reuse')?.checked
  const input = await readJson(file)
  if (!dialog.open || !$('#reuse')) return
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
    catch (err) { message(err.message); el.disabled=false }
  }
}

export async function showAuthor({project, scene, api, modal, esc, pick, apply, saveMemories}) {
  const controller = new AbortController()
  const { signal } = controller
  const title = 'AI 创作'
  let config, configError, input, step, request, saving = false
  const selectable = scene.lines.filter(l=>!l.locked).length
  const name = project.actors.some(a=>a.name==='制作人') && !project.actors.some(a=>a.name==='你') ? '制作人' : '你'
  const memoryCount = project.memories?.length || 0
  function dismiss(e) { if (saving) e.preventDefault() }
  dialog.addEventListener('cancel', dismiss, {signal})
  dialog.addEventListener('close', () => { controller.abort(); request?.abort() }, {once:true})
  modal(title,
    '<div class="seg" id="author-mode">'+button('write','点子编剧','picked')+button('direct','本场导演','')+button('memory','剧情记忆','')+'</div>'+
    '<section class="author-form" id="story-form">'+
      '<label><span id="idea-label">故事点子</span><textarea id="author-idea" rows="3" maxlength="2000" placeholder="最后一班车已经开走，小满却拿出两张明天的票。"></textarea></label>'+
      '<div class="row"><label><span>用户角色名</span><input id="stand-in" maxlength="36" value="'+esc(name)+'"></label>'+
      '<label id="scene-count"><span>篇幅</span><select id="author-count">'+[1,2,3,4].map(n=>'<option value="'+n+'" '+(n===2?'selected':'')+'>'+n+' 幕</option>').join('')+'</select></label></div>'+
      '<p class="direction" id="author-scope"></p>'+
      '<label class="checkbox" '+(!memoryCount?'hidden':'')+'><input id="use-memory" type="checkbox">从 '+memoryCount+' 条记忆中检索，每步最多引用 6 条</label>'+
      '<p class="dub-notice" id="author-service">正在读取模型配置…</p>'+
    '</section>'+
    '<section class="author-form" id="memory-form" hidden>'+
      '<label><span>每行一条，写下关系、约定或发生过的事</span><textarea rows="7" id="memories" placeholder="小满答应过你，错过末班车就陪你走回家。">'+esc((project.memories||[]).join('\n'))+'</textarea></label>'+
      button('import-memory',icon('folder')+'导入 Eidolon-SC 记忆')+
      '<p>解压导出包，选择 data.json。只提取有效记忆，导入后可在上方核对。最多 500 条，每条 1000 字。勾选检索后，相关片段会交给助手或模型。</p><p id="memory-note"></p>'+
    '</section>'+errorBox,
    button('manual','使用自己的助手')+button('generate','生成草稿','primary')+button('save-memory','保存记忆','primary'))
  let mode
  function switchMode(next) {
    if (mode==='memory' && next!==mode && $('#memories').value!==(project.memories||[]).join('\n'))
      return message('记忆有改动。请先保存，或关闭面板放弃改动。')
    mode = next
    const memory = next==='memory', direct = next==='direct'
    for (const b of $('#author-mode').children) b.classList.toggle('picked',b.id===next)
    $('#story-form').hidden = memory
    $('#memory-form').hidden = !memory
    $('#save-memory').hidden = !memory
    $('#manual').hidden = memory
    $('#generate').hidden = memory || !config?.configured
    $('#manual').className = config?.configured?'secondary':'primary'
    $('#scene-count').hidden = direct
    $('#idea-label').textContent = direct?'导演要求（选填）':'故事点子'
    $('#author-idea').placeholder = direct?'例如，嘴上轻松，其实很怕你离开。让镜头在回答前多停一下。':'最后一班车已经开走，小满却拿出两张明天的票。'
    $('#author-scope').textContent = direct ? '「'+scene.title+'」可重排 '+selectable+' 句。保留台词、已锁定的镜头和原录音。' :
      '先列大纲，再逐幕写台词和演出。沿用当前角色与背景，预览后新建工程。用户角色须与另一角色直接对话，排除百合题材。'
    $('#generate').disabled = $('#manual').disabled = direct && !selectable
    if (config) $('#author-service').textContent = config.configured ?
      config.model+' · '+config.host+'。生成将发送人设、创作内容和勾选的相关记忆，可能计费。共 '+(direct?1:+$('#author-count').value+1)+' 次请求。' :
      (configError || '未配置模型。')+' 可复制每一步提示词，再粘回助手的 JSON。也可在 .env 配置 STUDIO_AI_URL 和 STUDIO_AI_MODEL。'
    message('')
  }
  function busy(value) {
    saving = value
    for (const b of dialog.querySelectorAll('button')) b.disabled = value
  }
  $('#author-mode').onclick = e => { if (e.target.matches('button')) switchMode(e.target.id) }
  $('#author-count').onchange = () => switchMode(mode)
  $('#import-memory').onclick = () => pick('.json', async file => {
    const result = importEidolon(await readJson(file))
    if (signal.aborted) return
    const merged = [...new Set([...memoryRows(),...result.memories])]
    if (merged.length>500) return message('合并后超过 500 条，请先精简已有记忆')
    $('#memories').value = merged.join('\n')
    $('#memory-note').textContent = '合并后共 '+merged.length+' 条。'+result.warnings.join('。')
    message('')
  })
  const memoryRows = () => $('#memories').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
  $('#save-memory').onclick = async () => {
    const rows=memoryRows()
    if (rows.length>500 || rows.some(x=>x.length>1000)) return message('最多 500 条，每条 1000 字')
    busy(true)
    try { await saveMemories(rows) } catch(err) { message(err.message) }
    finally { busy(false) }
  }
  async function start(automatic) {
    input = { id:project.id, revision:project.revision, mode, idea:$('#author-idea').value,
      standIn:$('#stand-in').value.trim(), sceneId:scene.id, count:+$('#author-count').value,
      useMemories:$('#use-memory').checked, replies:[] }
    busy(true)
    try { step = await api('author',input,signal) }
    catch (err) { if(!signal.aborted) message(err.message); return }
    finally { if(!signal.aborted) busy(false) }
    if (automatic) run()
    else manual()
  }
  $('#generate').onclick = () => start(true)
  $('#manual').onclick = () => start(false)
  switchMode('write')
  try { config = await api('author',undefined,signal) }
  catch (err) { config = {configured:false}; configError = err.message }
  if (!signal.aborted && $('#author-mode') && !saving) switchMode(mode)

  function heading() {
    const n = input.replies.length+1
    return '<div class="step-name"><small>步骤 '+n+' / '+(mode==='write'?input.count+1:1)+' · 引用 '+step.memoryCount+' 条记忆</small><b>'+esc(step.label)+'</b></div>'+
      (step.outline?'<div class="outline">'+step.outline.scenes.map((s,i)=>'<p class="'+(i===n-2?'now':'')+'">'+(i+1)+'　'+esc(s.title)+' · '+esc(s.beat)+'</p>').join('')+'</div>':'')
  }
  async function run() {
    request = new AbortController()
    while (!signal.aborted && !step.project) {
      modal(title,heading()+'<p>生成中。停止后可以从当前步骤继续，已发出的请求可能计费。</p>',button('stop','停止生成'))
      $('#stop').onclick = () => request.abort()
      try {
        const result = await api('author',{...input,confirm:true},request.signal)
        if (signal.aborted) return
        input.replies.push(result.reply)
        step = result
      } catch (err) {
        if (signal.aborted) return
        modal(title,heading()+'<p class="dub-error">'+esc(request.signal.aborted?'已停止，前面的步骤已保留。':err.message)+'</p>',
          button('switch-manual','改用自己的助手')+button('retry','继续这一步','primary'))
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
    $('#copy-step').onclick = async e => {
      try { await navigator.clipboard.writeText(content); e.target.closest('button').textContent='已复制' }
      catch { message('请展开上方提示词手动复制') }
    }
    $('#accept-reply').onclick = async () => {
      const reply = $('#reply').value.trim()
      if (!reply) return message('请先粘贴回复')
      busy(true)
      try {
        const replies = [...input.replies,reply]
        step = await api('author',{...input,replies},signal)
        input.replies = replies
      } catch (err) { if (!signal.aborted) message(err.message); return }
      finally { if(!signal.aborted) busy(false) }
      step.project ? preview() : manual()
    }
  }
  function preview() {
    const write = mode==='write'
    modal('审阅分镜 · '+(write?'新工程':'本场导演'),
      '<b>'+esc(step.project.title)+'</b>'+review(step.project,esc,write?null:scene.id)+
      '<p>请核对表演与直接对话。'+(write?'保留原工程，不自动配音。':'只修改本场未锁定的表演，可撤销。')+'</p>'+errorBox,
      button('apply-draft',write?'创建新工程':'应用到本场','primary'))
    $('#apply-draft').onclick = async () => {
      busy(true)
      try {
        const result = await api('author',{...input,apply:true},signal)
        apply(result.project,mode)
      } catch(err) { message(err.message) }
      finally { busy(false) }
    }
  }
}
