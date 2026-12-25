// 283 Studio v2 field references:
// https://github.com/youjiwu123/shinycolors-story-player-and-studio/tree/f32932d5ca3150c9709a18ee740f4bccc4b65dd0
// schema/scproj.schema.json, studio-proto/studio-engine.js (compiled scenes and merged exports),
// studio-proto/proto-app.js (selected take, postGapMs and holdMs).
import { autoDirect, lineSeconds } from './director.mjs'

const object = v => v && typeof v === 'object' && !Array.isArray(v)
const clean = v => typeof v === 'string' ? v.trim() : ''
const clip = (value, size) => value.slice(0, size).replace(/[\uD800-\uDBFF]$/, '')
const nonnegative = v => Number.isFinite(v) && v >= 0 ? v : undefined
const ms = value => (nonnegative(value) ?? 0) / 1000
const narration = /^(旁白|叙述|解说|画外音|narrator|off|オフ|ナレーション)$/i
function check(ok, message) {
  if (!ok) throw new Error('283 Studio · ' + message)
}

// Prefer the author's intent to inferred expressions or the wording of a line.
function mood(value) {
  const tag = clean(value).toLowerCase().replace(/^face_/, '').replace(/\d+$/, '')
  if (/^(angry|anger|annoyed|tsun)(_|$)/.test(tag)) return 'angry'
  if (/^(shy|confess_shy|earnest_blush|earnest_shy|earnest_tense|awkward|flustered)(_|$)/.test(tag)) return 'shy'
  if (/^(sad|cry|sigh|trouble|troubled|tired)(_|$)/.test(tag)) return 'sad'
  if (/^(surp|surprise|surprised|shock|fear|panic|fluster_panic)(_|$)/.test(tag)) return 'surprised'
  if (/^(think|thinking|serious|deadpan)(_|$)/.test(tag)) return 'thinking'
  if (/^(joy|happy|glad|smile|idol|excite|doya|smug|gentle|tender|warm|wry|forced|coverup|bitter_smile)(_|$)/.test(tag)) return 'happy'
  if (/^(neutral|calm|wait)(_|$)/.test(tag)) return 'neutral'
}

function performance(line, row, meta, warnings) {
  const m = row._meta || {}
  const direction = [line.kind === 'thought' && '内心独白', m.offScreen && '画外音', clean(m.note)].filter(Boolean)
  if (direction.length) line.direction = clip(direction.join(' · '), 200)
  const body = clean(row.charAnim1).toLowerCase().replace(/\d+$/, '')
  if (line.speaker) {
    if (/^(yes|nod|hello)$/.test(body)) line.motion = 'nod'
    if (/^(no|anger|shake)$/.test(body)) line.motion = 'shake'
    if (/^(surp|shock|glad|jump)$/.test(body)) line.motion = 'bounce'
    if (/^(shy|lean)$/.test(body)) line.motion = 'lean'
    if (body === 'wait') line.motion = 'none'
    if (Number.isFinite(row.charScale) && row.charScale > 0 && row.charScale < .9) line.shot = 'wide'
    if (Number.isFinite(row.charScale) && row.charScale >= 1.1) line.shot = 'close'
    if (m.stageAction === 'lean_close') {
      line.motion = 'lean'
      line.shot = 'close'
    }
    if (m.stageAction === 'step_back') line.shot = 'wide'
    if (m.stageAction === 'stumble') line.motion = 'shake'
    if (m.stageAction === 'flash_shock') line.motion = 'bounce'
  }
  const take = m.takeSelected && Array.isArray(m.takes) && m.takes.find(t => t?.id === m.takeSelected)
  const seconds = ms(take?.durationMs) || nonnegative(row.dur)
    || ms(row.autoWaitTime) || (row.waitType === 'time' ? ms(row.waitTime) : 0)
  const hold = nonnegative(m.holdMs) ?? 0
  // In 283, a long legacy hold replaces the global gap if the row has no explicit gap.
  const gap = nonnegative(m['x-postGapMs']) ?? (hold > 500 ? hold : nonnegative(meta['x-postGapMs'])) ?? 50
  // Keep long holds in the imported timeline. Re-dubbing supports up to 2s of silence.
  const pause = Math.max(hold, Math.min(5000, gap)) / 1000
  line.pause = Math.min(2, pause)
  if (pause > 2) warnings.add('超过 2 秒的停顿保留在镜头时长中，重新配音时最多保留 2 秒')
  const duration = lineSeconds({ ...line, audioDuration: seconds, pause })
  check(duration <= 900, '第 ' + line.id.slice(5) + ' 句时长超过 900 秒')
  line.duration = Math.max(.1, duration)
}

export function import283(input, actors = []) {
  check(input?.format !== 'scpack', '请选择工程包 stories 文件夹里的 .scproj.json，不能直接导入 pack.json 清单')
  const bare = Array.isArray(input)
  check(bare || (input?.format === 'scproj' && input.formatVersion === 2 && object(input.meta)),
    '请选择 v2 的 .scproj.json 工程或 283 剧情行数组')
  const rows = bare ? input : input.lines
  const meta = bare ? {} : input.meta
  check(Array.isArray(rows) && rows.length && rows.every(object), 'lines 必须是非空的剧情行数组')
  check(!bare || rows.some(r => r._meta || r.charLabel || r.textFrame || r.textCtrl || r.speakerZh || r.zh),
    '未找到 283 剧情行标记')
  const title = clip(clean(meta.titleZh) || clean(meta.title) || clean(meta.id) || '283 剧本', 100)
  const warnings = new Set()
  const local = structuredClone(actors)
  const names = new Map(local.map(a => [a.name, a.id]))
  const ids = new Set(local.map(a => a.id))
  // Some lines only have the original name. Resolve aliases before assigning actors.
  const aliases = new Map([['プロデューサー', '制作人']])
  for (const r of rows) {
    const translated = clean(r._meta?.speakerZh) || clean(r.speakerZh)
    if (translated && clean(r.speaker)) aliases.set(clean(r.speaker), translated)
    if (translated && !narration.test(translated) && clean(r.charLabel)) aliases.set(clean(r.charLabel), translated)
  }
  let next = 1
  function actorId(row, m) {
    const label = clean(row.charLabel) || clean(m.offScreenChar)
    const character = object(meta.characters) && Object.hasOwn(meta.characters, label) && meta.characters[label]
    const original = clean(row.speaker)
    const translated = clean(m.speakerZh) || clean(row.speakerZh)
    if (narration.test(translated || original) || (row.speaker === '' && !translated)) return ''
    const name = translated || aliases.get(original) || aliases.get(label) || clean(character?.nameZh)
      || original || clean(character?.name) || label
    if (!name) return ''
    check(name.length <= 48, '角色名超过 48 个字符')
    if (!names.has(name)) {
      while (ids.has('actor-' + next)) next++
      const id = 'actor-' + next++
      local.push({ id, name, sprites: {}, description: '', color: name === '制作人' ? '#638dc9' : '#9583dc' })
      names.set(name, id)
    }
    return names.get(name)
  }

  const scenes = [], source = []
  let current = '', heading = title, previous
  for (const [i, row] of rows.entries()) {
    const m = row._meta ?? {}
    check(object(m), '第 ' + (i + 1) + ' 行的 _meta 格式无效')
    check([row.text, row.zh, m.zh].every(v => v == null || typeof v === 'string'), '第 ' + (i + 1) + ' 行台词格式无效')
    if (row.select || row.nextLabel) warnings.add('分支按文件顺序展开，请手动删去其他路线。选项和跳转未导入')
    const scene = clean(m['x-sceneId']) || (Number.isInteger(m['x-sceneIndex']) ? String(m['x-sceneIndex']) : '')
    const beat = clean(m['x-beatId']) || clean(m.beatId) || (Number.isInteger(m.act) ? String(m.act) : '')
    if (scene) {
      current = 'scene-' + scene
      heading = clean(m['x-sceneTitle']) || scene
    } else if (beat) {
      current = 'beat-' + beat
      heading = clean(m['x-beatTitle']) || clean(m.beatTitle) || (m.act ? '第 ' + beat + ' 幕' : beat)
    }
    const original = clean(row.text)
    const text = clean(m.zh) || clean(row.zh) || original
    if (!text) continue // Set-up, transition and other stage-only cues are not narration.
    check(text.length <= 2000, '第 ' + (i + 1) + ' 行的台词超过 2000 字')
    check(source.length < 5000, '台词超过星幕的 5000 句上限')
    if (current !== previous) {
      scenes.push({ id: 'scene-' + (scenes.length + 1), title: clip(heading, 150), lines: [], bg: '' })
      previous = current
    }
    const hint = mood(m['x-emotion']) || mood(m.surfaceEmotion) || mood(row.charAnim2) || mood(row.charAnim1)
    source.push(row)
    scenes.at(-1).lines.push({
      id: 'line-' + source.length, speaker: actorId(row, m), text, audio: '', audioDuration: 0, locked: false,
      ...(original && original !== text ? { ja: clip(original, 2400) } : {}),
      ...(m['x-innerMonologue'] === true ? { kind: 'thought' } : {}),
      ...(hint ? { emotionHint: hint } : {}),
    })
  }
  check(source.length, '没有找到可导入的台词或旁白')
  const project = autoDirect({ actors: local, scenes })
  let index = 0
  for (const scene of project.scenes)
    for (const line of scene.lines) performance(line, source[index++], meta, warnings)
  warnings.add('优先使用中文，动作和景别近似转换。未导入 Spine、音画素材及独立舞台指令')
  return { title, ...project, warnings: [...warnings] }
}
