// Field references at https://github.com/qwq13243/Kaibun-SC/tree/61412ed9c1598c39edced411a8101d84c95bbc25
// backend/script_import.py (kaibun-script-v1), backend/server.py (GET /stories/{id})
// and kaibun-mcp/client.py (kaibun_get_scene_script).
import { autoDirect, lineSeconds } from './director.mjs'
import { emotions } from './shared.mjs'

const object = value => value && typeof value === 'object' && !Array.isArray(value)
const clean = value => typeof value === 'string' ? value.trim() : ''
const clip = (text, limit) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(id)
const mood = value => value === 'calm' ? 'neutral'
  : typeof value === 'string' && Object.hasOwn(emotions, value) ? value : ''
function check(ok, message) {
  if (!ok) throw new Error('Kaibun · ' + message)
}

// Import text and a small, explicit subset of performance cues. Neither local
// filenames nor asset URLs, voice IDs or application IDs come from the document.
export function importKaibun(input, actors = []) {
  check(object(input) && (input.format == null || input.format === 'kaibun-script-v1'), '不支持的剧本格式')
  const single = Number.isInteger(input.scene_index) && input.scene_index >= 0 && Array.isArray(input.lines)
  const source = single ? [input] : input.scenes
  check(Array.isArray(source) && source.length && source.length <= 64, '需要 1 至 64 幕 scenes 或 MCP 单幕结果')
  const outline = input.outline ?? input
  const guests = outline.guests ?? []
  check(Array.isArray(guests), 'guests 应为数组')
  const names = new Map([['producer', '制作人']])
  for (const guest of guests) {
    check(validId(guest?.id) && !names.has(guest.id) && guest.id !== 'narrator' && clean(guest.name), '配角 ID 重复或缺少姓名')
    names.set(guest.id, clip(clean(guest.name), 48))
  }
  const cast = outline.cast
  check(cast == null || (Array.isArray(cast) && cast.every(id => validId(id) && !names.has(id))), 'cast 应为正式角色 ID 数组')
  const allowed = cast == null ? null : new Set([...cast, ...names.keys()])
  const warnings = new Set()
  const local = structuredClone(actors)
  const byName = new Map(local.map(a => [a.name, a]))
  const ids = new Set(local.map(a => a.id))
  const used = new Map()
  let next = 1, count = 0
  function actorId(key, where) {
    if (key === 'narrator') return ''
    check(validId(key) && (!allowed || allowed.has(key)), where + '的 speaker 无效或未登记')
    const name = names.get(key) || key
    check(!used.has(name) || used.get(name) === key, where + '与其他角色重名，请先区分角色名')
    used.set(name, key)
    if (!byName.has(name)) {
      while (ids.has('actor-' + next)) next++
      const actor = { id: 'actor-' + next++, name, description: '', color: key === 'producer' ? '#638dc9' : '#9583dc', sprites: {} }
      byName.set(name, actor)
      local.push(actor)
    }
    return byName.get(name).id
  }

  const scenes = source.map((scene, i) => {
    const label = '第 ' + (single ? input.scene_index + 1 : i + 1) + ' 幕'
    check(Array.isArray(scene?.lines) && scene.lines.length, label + '缺少台词 lines')
    const lines = scene.lines.map((row, j) => {
      const where = label + '第 ' + (j + 1) + ' 句'
      check(++count <= 5000, '台词超过星幕的 5000 句上限')
      const text = clean(row?.zh), ja = clean(row?.ja)
      check(text && text.length <= 2000, where + '需提供 1 至 2000 字的中文字幕 zh')
      check(ja && ja.length <= 2400, where + '缺少日语原文 ja 或原文过长')
      const speaker = actorId(row.speaker, where)
      const emotionHint = mood(row.emotion)
      check(emotionHint, where + '的 emotion 无效')
      return {
        id: 'line-' + count, speaker, text, ja, emotionHint, locked: false, audio: '', audioDuration: 0,
        ...(row.kind === 'thought' ? { kind: 'thought' } : {}),
      }
    })
    const title = clean(scene.place) || (!single && clean(scene.title)) || label
    return { id: 'scene-' + (i + 1), title: clip(title, 150), bg: '', lines }
  })
  const project = autoDirect({ actors: local, scenes })
  project.scenes.forEach((scene, i) => {
    const src = source[i], rows = src.lines
    const direction = clean(src.direction) || clean(input.outline?.scenes?.[i]?.direction)
    const speakers = [...new Set(rows.map(row => row.speaker).filter(key => key !== 'narrator'))]
    scene.lines.forEach((line, j) => {
      const row = rows[j]
      const chorus = Array.isArray(row.speakers) && row.speakers.length > 1
      if (chorus) warnings.add('齐声台词仅保留主说话人')
      const notes = [line.kind === 'thought' && '内心独白', chorus && '齐声', j === 0 && direction].filter(Boolean)
      if (notes.length) line.direction = clip(notes.join(' · '), 200)
      // Kaibun plays a transition before a cue (backend/video_stage.html).
      // A StarCurtain pause belongs to the preceding line, even across scenes.
      const transition = j === 0 ? src.transition : row.line_transition?.transition ?? src.line_transitions?.[row.id]
      if (transition === 'pause' && (i || j)) {
        const length = j === 0 ? src.transition_length : row.line_transition?.duration ?? src.line_transition_lengths?.[row.id]
        const previous = j ? scene.lines[j-1] : project.scenes[i-1].lines.at(-1)
        previous.pause = length === 'long' ? 1.4 : length === 'medium' ? .8 : .4
        previous.duration = lineSeconds(previous, j === 0)
      }
      if (transition === 'fade') warnings.add('淡入淡出转为直接切换')
      const focus = row.focus ?? row.shot?.cast ?? row.visible
      if (line.speaker && Array.isArray(focus)) {
        if (focus.length === 1 && focus[0] === row.speaker) line.shot = 'close'
        else if (focus.length > 1) line.shot = 'wide'
      }
      // Only infer a reaction when the other speaker is unambiguous.
      if (speakers.length !== 2 || !line.speaker) return
      const other = speakers.find(key => key !== row.speaker)
      const reaction = mood(row.actor_states?.[other]?.emotion ?? row.shot?.poses?.[other]?.mood ?? row.auto_poses?.[other]?.mood)
      if (reaction) line.reaction = reaction
    })
  })
  warnings.add('使用中文字幕，可在演出设置中展开日文原文。未导入外部素材、配音和精细舞台动作')
  return { title: clip(clean(input.title) || clean(input.premise) || 'Kaibun 剧本', 100), ...project, warnings: [...warnings] }
}
