import { screen } from './screening.mjs'
import { timecode } from './shared.mjs'

// Keep the previous form intact, including uncommitted text and comparison
// checkboxes. Reviewing never applies a draft or launches voice synthesis.
export function showReview({dialog,modal,esc,api,project,sceneId,base,draft,config,signal,onLine}) {
  const body = dialog.querySelector('#dialog')
  const original = [...body.childNodes]
  const scroll = dialog.scrollTop
  const $ = selector=>dialog.querySelector(selector)
  const controller = new AbortController()
  const life = AbortSignal.any([signal,controller.signal])
  let request
  const back = id => {
    controller.abort()
    body.replaceChildren(...original)
    dialog.scrollTop = scroll
    if (id) onLine(id)
  }
  const sceneOptions = project.scenes.filter(s=>s.lines.length).map(s=>
    '<option value="'+esc(s.id)+'">'+esc(s.title)+'</option>').join('')
  modal('分镜审片'+(draft?' · 未应用草稿':''),
    '<section id="screening">'+
      '<div class="row"><select id="review-scope" aria-label="审片范围">'+
      (draft?.mode==='direct'?'':'<option value="">全片</option>')+sceneOptions+'</select><small id="review-count"></small></div>'+
      '<div id="review-findings"></div>'+
      '<p class="dub-notice">本地检查画面可见性、动作重复和时长。AI 根据分镜数据检查潜台词、反应时机和前后衔接，不读取视频或录音。</p>'+
      '<label><span>审片重点（选填）</span><input id="review-focus" maxlength="2000" placeholder="例如，观众会不会提前猜到结局？"></label>'+
      (config.configured?'<p>模型审片会向 '+esc(config.host)+' 发送本次分镜和人设，调用一次，可能计费。</p>':'')+
      '<div class="row">'+
        '<button class="secondary" id="review-manual">使用自己的助手</button>'+
        (config.configured?'<button class="primary" id="review-model">模型审片</button>':'')+
      '</div>'+
      '<section id="review-exchange" hidden>'+
        '<details><summary>查看发给助手的内容</summary><textarea readonly rows="4" id="review-prompt"></textarea></details>'+
        '<button id="review-copy" class="secondary">复制审片提示词</button>'+
        '<label><span>粘贴助手返回的审片 JSON</span><textarea rows="3" id="review-reply"></textarea></label>'+
        '<button class="primary" id="review-submit">查看意见</button>'+
      '</section><p role="alert" class="dub-error" id="review-error" hidden></p>'+
    '</section>',
    '<button class="secondary" id="review-back">返回'+(draft?'分镜对比':'创作')+'</button>')
  dialog.scrollTop = 0
  const scope = $('#review-scope')
  scope.value = sceneId || ''
  scope.disabled = draft?.mode==='direct'
  $('#review-back').onclick = ()=>back()
  const error = text => {
    $('#review-error').textContent = text
    $('#review-error').hidden = !text
  }
  let lookup, local
  function showNotes(notes) {
    const ai = Array.isArray(notes)
    const suggestions = []
    const cards = (list,origin) => list.slice(0,30).map(note=>{
      const entry=lookup.get(note.lineId)
      if (!entry) return ''
      const {line,actor,scene,lineIndex}=entry
      const action = draft ? '定位分镜' : '重排这句'
      const index = suggestions.push(note)-1
      return '<article><div class="who"><b>'+esc(scene.title)+' · 第 '+(lineIndex+1)+' 句</b><span class="grow"></span>'+
        (!draft && line.locked ? '<small>已锁定</small>' :
          '<button class="secondary" data-inspect="'+esc(line.id)+'" data-note="'+index+'">'+action+'</button>')+
        '</div><p>'+esc(actor?.name||'旁白')+'　'+esc(line.text)+'</p>'+
        '<strong>'+origin+' · '+esc(note.issue)+'</strong>'+
        (note.suggestion?'<p>'+esc(note.suggestion)+'</p>':'')+'</article>'
    }).join('')
    const host = $('#review-findings')
    host.innerHTML = '<div class="who"><b>本地检查 · '+local.notes.length+' 项</b>'+
      (ai?'<b>AI 建议 · '+notes.length+' 项</b>':'')+'</div>'+
      ((local.notes.length || notes?.length)?'<div class="script-review">'+
        (ai?cards(notes,'AI'):'')+cards(local.notes,'本地')+'</div>':'<p>当前范围未发现需调整的项目。</p>')+
      (local.notes.length>30?'<small>仅显示前 30 条本地提示，可按场次查看。</small>':'')
    host.onclick = e => {
      const note = suggestions[e.target.closest('[data-inspect]')?.dataset.note]
      if (note) back({id:note.lineId, suggestion:(note.suggestion||note.issue).slice(0,2000)})
    }
    host.scrollIntoView({block:'nearest'})
  }
  function refresh() {
    const scenes = project.scenes.filter(s=>!scope.value || s.id===scope.value)
    local = screen({...project,scenes})
    lookup = new Map(local.entries.map(e=>[e.line.id,e]))
    $('#review-count').textContent = local.entries.length+' 句 · '+timecode(local.duration)
    $('#review-exchange').hidden = true
    $('#review-reply').value = ''
    error('')
    showNotes()
  }
  function params() {
    const idea = $('#review-focus').value.trim()
    return {...base,mode:'review',...(draft && {draft}),...(scope.value && {sceneId:scope.value}),...(idea && {idea})}
  }
  async function run(kind) {
    if (request) return
    error('')
    const args = params()
    if (kind==='submit') args.replies=[$('#review-reply').value.trim()]
    if (kind==='model') args.confirm=true
    const buttons = [...$('#screening').querySelectorAll('button,input,select,textarea')].filter(el=>!el.disabled)
    buttons.forEach(el=>el.disabled=true)
    const trigger = $('#review-'+kind)
    const label = trigger.textContent
    trigger.textContent='检查中…'
    request = api('author',args,life)
    try {
      const result = await request
      if (life.aborted) return
      if (kind==='manual') {
        $('#review-prompt').value=result.messages.map(m=>m.content).join('\n\n')
        $('#review-exchange').hidden=false
        $('#review-copy').textContent='复制审片提示词'
        $('#review-exchange').scrollIntoView({block:'nearest'})
      } else {
        $('#review-exchange').hidden=true
        showNotes(result.review.notes)
      }
    } catch(e) {
      if (!life.aborted) error(e.message)
    } finally {
      request = null
      trigger.textContent = label
      buttons.forEach(el=>el.disabled=false)
    }
  }
  scope.onchange = refresh
  $('#review-focus').oninput = ()=>{ $('#review-exchange').hidden=true }
  $('#review-manual').onclick = ()=>run('manual')
  $('#review-submit').onclick = ()=>run('submit')
  if (config.configured) $('#review-model').onclick = ()=>run('model')
  $('#review-copy').onclick = async e => {
    try {
      await navigator.clipboard.writeText($('#review-prompt').value)
      e.target.textContent='已复制'
    } catch { if (!life.aborted) error('请展开上方提示词手动复制。') }
  }
  refresh()
}
