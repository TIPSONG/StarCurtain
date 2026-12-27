import { emotions } from './shared.mjs'
import { assignVoices, voicePlan } from './dubbing.mjs'
import { icon } from './icons.mjs'

const dialog = document.querySelector('dialog')
const $ = selector => dialog.querySelector(selector)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

// The dialog owns at most one active request. Unfinished server jobs are
// discoverable on reload; closing a single-line editor aborts its request.
export async function showVoices({ project, entry, single, running, api, modal, esc, avatar,
                                    saveAssignments, applyBatch, applySingle, rememberExport }) {
  const { line, actor } = entry
  let scene = entry.scene
  const assignments = new Map()
  const controller = new AbortController()
  const { signal } = controller
  let profiles, busy = false, sceneId, active
  const title = single ? '单句配音' : '角色配音'
  const action = (id, label, css = 'secondary') =>
    '<button type="button" class="' + css + '" id="' + id + '">' + label + '</button>'
  const errorBox = '<p class="dub-error" role="alert" hidden></p>'
  const footer = '<span class="grow"></span>' + action('dub-retry', '重新连接')
  const notice = '<p class="dub-notice">生成时会把所选台词发给本机 AnimaVN 配置的语音服务。远程服务可能联网并计费。</p>'
  const loading = () => modal(title, '<p>正在读取本机 AnimaVN 音色…</p>', '')
  function close() {
    controller.abort()
    dialog.removeEventListener('cancel', preventDismiss)
  }
  function preventDismiss(e) {
    if (busy && !single) e.preventDefault()
  }
  function setBusy(value) {
    busy = value
    for (const el of dialog.querySelectorAll('input,select,button')) {
      if (el.id !== 'dub-stop' && !(single && el.dataset.act === 'close')) el.disabled = value
    }
  }
  function showError(error) {
    if (signal.aborted || !dialog.open) return
    const box = $('.dub-error')
    if (box) {
      box.hidden = false
      box.textContent = error.message
    }
  }
  function selector(key, name, chosen) {
    const select = document.createElement('select')
    select.setAttribute('aria-label', name + '音色')
    select.dataset.speaker = key
    select.add(new Option(single ? '请选择音色' : '跳过此角色', ''))
    for (const v of profiles) select.add(new Option(v.name, v.id))
    if (chosen && !profiles.some(p => p.id === chosen)) {
      const missing = new Option('原音色不可用，请重选', chosen)
      missing.disabled = true
      select.add(missing)
    }
    select.value = chosen
    return select
  }
  async function load() {
    loading()
    try {
      profiles = await api('voices', undefined, signal)
      if (signal.aborted || !dialog.open) return
      if (!profiles.length) throw new Error('暂无可用音色，请先在 AnimaVN 中添加音色并配置语音服务。')
      if (single) editSingle()
      else editBatch()
    } catch (e) {
      if (signal.aborted || !dialog.open) return
      modal(title, '<div class="dub-empty">' + icon('audio') +
        '<b>暂时无法配音</b><p>' + esc(e.message) + '</p></div><p>你仍可在「演出设置」中导入本地录音，或保留静音直接导出。</p>', footer)
      $('#dub-retry').onclick = load
    }
  }

  function editSingle() {
    const name = actor?.name || '旁白'
    modal(title, '<div class="dub-quote"><b>' + esc(name) + ' · ' + emotions[line.emotion] +
      '</b><p>' + esc(line.text) + '</p></div><label id="dub-profile">本句音色</label>' +
      (line.audio ? '<p>生成成功后会替换本句录音。</p>' : '') + notice + errorBox,
      action('dub-speak', '生成这句配音', 'primary'))
    const assigned = line.speaker ? actor?.voiceId : project.narratorVoiceId
    const select = selector(line.speaker || '', name, assigned ||
      profiles.find(p => p.name === name)?.id || '')
    $('#dub-profile').append(select)
    const button = $('#dub-speak')
    select.onchange = () => { button.disabled = !profiles.some(p => p.id === select.value) }
    select.onchange()
    button.onclick = async () => {
      setBusy(true)
      button.textContent = '合成中…'
      $('.dub-error').hidden = true
      try {
        const clip = await api('voice', { profile_id: select.value, emotion: emotions[line.emotion], text: line.text.trim() }, signal)
        if (signal.aborted || !dialog.open) return
        applySingle(line, clip)
        dialog.close()
      } catch (e) {
        showError(e)
      } finally {
        if (button.isConnected) {
          setBusy(false)
          button.textContent = '生成这句配音'
        }
      }
    }
  }

  function editBatch() {
    assignments.clear()
    for (const a of project.actors) assignments.set(a.id, a.voiceId || '')
    assignments.set('', project.narratorVoiceId || '')
    modal(title, '<div class="dub-scope seg">' + action('dub-all', '整个工程', '') +
      action('dub-scene', '当前场次', '') + '</div><div class="dub-overview" aria-live="polite"></div>' +
      '<div class="dub-roles"></div><div class="who"><p class="dub-tips grow"></p>' +
      action('dub-preflight','配音预检') + '</div><div id="dub-check-result" aria-live="polite" hidden></div>' +
      '<section id="dub-movie"><label class="checkbox"><input type="checkbox" id="dub-mp4">配音完成后导出 MP4</label>' +
      '<div class="row" id="dub-quality" hidden><label><span>分辨率</span><select id="dub-height"><option value="720">1280 × 720</option><option value="1080">1920 × 1080</option></select></label>' +
      '<label><span>帧率</span><select id="dub-fps"><option>24</option><option>30</option></select></label></div></section>' +
      notice + errorBox,
      action('dub-save', '保存音色') + action('dub-start', '开始配音', 'primary'))
    const start = $('#dub-start')
    const movie = $('#dub-mp4')
    const check = $('#dub-preflight')
    const result = $('#dub-check-result')
    let inspection, checking
    if (active?.exportMp4) {
      movie.checked = true
      $('#dub-height').value = active.height
      $('#dub-fps').value = active.fps
    }
    movie.onchange = summarize
    $('#dub-scene').title = scene.title
    function clearCheck() {
      inspection = undefined
      result.hidden = true
      result.replaceChildren()
    }
    function displayCheck({preflight,lines}) {
      inspection = preflight
      const {cached,generate,repeat,reusable,fallback,unavailable,unknown} = preflight
      const summary = [[generate,'预计新生成'],[cached,'缓存命中'],[fallback,'情绪回退']]
      const extra = [[repeat,'句重复'],[reusable,'句可恢复'],[unavailable,'句不可用'],[unknown,'句未确认']]
        .filter(([count]) => count).map(([count,label]) => count + ' ' + label).join(' · ')
      const problems = lines.filter(l => l.fallback || l.status==='unavailable' || l.status==='unknown')
      const positions = new Map(project.scenes.flatMap(s => s.lines).map((l,i) => [l.id,{pos:i+1,line:l}]))
      const speakers = new Map(project.actors.map(a => [a.id,a.name]))
      const detail = problems.slice(0,20).map(l => {
        const {pos,line} = positions.get(l.lineId)
        const reason = l.status==='unavailable' ? '请检查音色和参考音频' : l.status==='unknown' ?
          '无法确认，请检查本机服务' : emotions[line.emotion] + ' → ' + (l.emotion || '默认语气')
        return '<p>第 ' + pos + ' 句 · ' + esc(speakers.get(line.speaker) || '旁白') + ' · ' + esc(reason) + '</p>'
      }).join('')
      result.innerHTML = '<div class="dub-overview">' +
        summary.map(([count,label]) => '<div><b>'+count+'</b>'+label+'</div>').join('')+'</div>' +
        (extra ? '<p>'+extra+'</p>' : '') +
        (detail ? '<details><summary>查看需核对的台词'+(problems.length>20?'（前 20 句）':'')+'</summary>'+detail+'</details>' : '') +
        '<small>重复台词按首次生成估算。情绪回退单独统计。</small>'
      result.hidden = false
    }
    check.onclick = async () => {
      if (checking) { checking.abort(); return }
      if (busy) return
      clearCheck()
      checking = new AbortController()
      setBusy(true)
      $('.dub-error').hidden = true
      check.disabled = false
      check.textContent = '停止预检'
      try {
        const report = await api('dub', {id:project.id,revision:project.revision,sceneId,
          assignments:Object.fromEntries(assignments),preflight:true},AbortSignal.any([signal,checking.signal]))
        if (!signal.aborted && !checking.signal.aborted) displayCheck(report)
      } catch (e) {
        if (!checking.signal.aborted) showError(e)
      } finally {
        checking = undefined
        if (start.isConnected) {
          setBusy(false)
          check.textContent = '配音预检'
          summarize()
        }
      }
    }
    function summarize() {
      const p = assignVoices(project, assignments)
      const { total, skipped, lines } = voicePlan(p, sceneId)
      const unused = skipped.unassigned + skipped.invalid
      const unavailable = inspection?.unavailable || lines.some(l => !profiles.some(v => v.id === l.profile_id))
      $('.dub-overview').innerHTML = [
        [total, '待配音'], [skipped.recorded, '保留录音'], [unused, '跳过']
      ].map(([count, label]) => '<div><b>' + count + '</b>' + label + '</div>').join('')
      check.disabled = total === 0
      $('.dub-tips').textContent = (unavailable ? '音色不可用，请重选或跳过。' :
        '本机预检缓存和情绪，不合成。') +
        (skipped.invalid ? '跳过了 ' + skipped.invalid + ' 句无可读文字或超过 500 字的台词。' : '')
      const render = !sceneId && movie.checked
      $('#dub-movie').hidden = !!sceneId
      $('#dub-quality').hidden = !render
      if (render && unused) $('.dub-tips').textContent += '视频中有 '+unused+' 句将保留静音。'
      start.disabled = unavailable || (!total && !render)
      start.textContent = render ? (total ? '配音 '+total+' 句并导出' : '仅导出 MP4') : '配音 '+total+' 句'
    }
    function showScope(id) {
      clearCheck()
      sceneId = id
      $('#dub-scene').setAttribute('aria-pressed', String(!!id))
      $('#dub-all').setAttribute('aria-pressed', String(!id))
      const roles = $('.dub-roles')
      roles.replaceChildren()
      const counts = new Map()
      for (const s of id ? [scene] : project.scenes) {
        for (const l of s.lines) {
          const key = l.speaker || ''
          const count = counts.get(key) || { total: 0, ready: 0 }
          count.total++
          if (l.audio) count.ready++
          counts.set(key, count)
        }
      }
      for (const [key, count] of counts) {
        const a = project.actors.find(a => a.id === key)
        const name = a?.name || '旁白'
        const row = document.createElement('div')
        row.className = 'dub-role'
        row.innerHTML = avatar(a, 'neutral') + '<div><b>' + esc(name) + '</b><small>已配 ' +
          count.ready + ' / ' + count.total + ' 句</small></div>'
        const select = selector(key, name, assignments.get(key))
        select.onchange = () => { assignments.set(key, select.value); clearCheck(); summarize() }
        row.append(select)
        roles.append(row)
      }
      summarize()
    }
    async function submit(generate) {
      if (busy) return
      setBusy(true)
      $('.dub-error').hidden = true
      try {
        const saved = await saveAssignments(assignments)
        project = saved
        if (!generate) return dialog.close()
        const output = !sceneId && movie.checked
          ? { exportMp4:true, height:+$('#dub-height').value, fps:+$('#dub-fps').value } : {}
        const job = await api('dub', { id: saved.id, revision: saved.revision, sceneId, confirm: true, ...output })
        await watch(job)
      } catch (e) {
        if (start.isConnected) {
          setBusy(false)
          summarize()
        }
        showError(e)
      }
    }
    $('#dub-all').onclick = () => showScope()
    $('#dub-scene').onclick = () => showScope(scene.id)
    $('#dub-save').onclick = () => submit(false)
    start.onclick = () => submit(true)
    showScope(sceneId)
  }

  async function watch(job) {
    active = job
    const heading = job.exportMp4 ? '配音与成片' : title
    modal(heading, '<div class="dub-process" role="status"><b></b><progress max="1"></progress><p></p></div>' +
      errorBox, action('dub-stop', job.exportMp4 ? '停止任务' : '停止配音'))
    setBusy(true)
    const stop = $('#dub-stop')
    const lines = new Map(project.scenes.flatMap(s => s.lines.map(l => [l.id, l])))
    stop.onclick = async () => {
      stop.disabled = true
      try {
        await api('cancel', { id: active.id })
        stop.textContent = '正在停止…'
      } catch (e) {
        stop.disabled = false
        showError(e)
      }
    }
    try {
      while (active.status === 'running') {
        const checking = active.phase === 'checking'
        const rendering = active.phase === 'rendering'
        const percent = Math.round((active.total ? active.progress*2-1 : active.progress)*100)
        $('.dub-process b').textContent = checking ? '正在检查视频导出环境…' : rendering ? '正在导出 MP4　'+percent+'%' :
          '正在配音　' + active.completed + ' / ' + active.total
        $('.dub-process progress').value = active.progress
        const line = lines.get(active.activeLineId)
        $('.dub-process p').textContent = checking ? '确认浏览器和 FFmpeg 可用后再开始配音。' : rendering ?
          active.height+'p · '+active.fps+' fps · 已保存 '+active.completed+' 句新录音' : line?.text || '正在检查音色…'
        await delay(450)
        active = await api('jobs/' + job.id)
      }
      const latest = await api('projects/' + project.id)
      applyBatch(latest, active)
      const index = latest.scenes.flatMap(s => s.lines).findIndex(l => l.id === active.activeLineId)
      const reason = active.status === 'failed'
        ? '<p class="dub-error">' + (index === -1 ? '' : '第 ' + (index + 1) + ' 句 · ') + esc(active.error) + '</p>' : ''
      const stopped = active.status !== 'done'
      const scope = latest.scenes.find(s => s.id === (active.sceneId || scene.id))
      const retry = stopped && (!active.sceneId || scope)
      const result = active.exportMp4 ? (stopped ? '制作已停止' : '成片已就绪') : (stopped ? '配音已停止' : '配音完成')
      if (active.url) rememberExport(active)
      modal(heading, '<div class="dub-empty">' + icon(stopped ? 'pause' : 'check') + '<b>' +
        result + '</b><p>已保存 ' + active.completed + ' / ' + active.total +
        ' 句录音。' + (active.reused ? '其中恢复了 '+active.reused+' 句。' : '') +
        (active.recoverable ? '本句录音已临时保留，30 分钟内重试可复用未改动的录音。' : '') +
        (retry ? '重新开始时会跳过已保存的录音。' : '') + '</p>' +
        (active.url?'<a id="dub-download" href="'+esc(active.url)+'" download>下载 MP4 · '+active.height+'p</a>':'') +
        '</div>' + reason,
        (retry ? action('dub-again', '重新选择') : '') + action('dub-finish', '返回工程', 'primary'))
      $('#dub-finish').onclick = () => dialog.close()
      if (retry) $('#dub-again').onclick = () => {
        project = latest
        scene = scope || latest.scenes.find(s => s.lines.length)
        sceneId = active.sceneId
        load()
      }
    } catch (e) {
      modal(title, '<p>任务状态暂时无法确认。请检查工作台服务，恢复后重新查询。</p>' + errorBox,
        action('dub-refresh', '重新查询'))
      showError(e)
      $('#dub-refresh').onclick = () => watch(active)
    } finally {
      setBusy(false)
    }
  }

  dialog.addEventListener('close', close, { once: true })
  dialog.addEventListener('cancel', preventDismiss)
  if (running) await watch(running)
  else await load()
}
