// Shared by the editor and Node. No assets, clocks or network access required.
const colors = ['#9583dc', '#db789c', '#4ea8a2', '#dd9457', '#638dc9', '#a08b71']
const cues = [
  ['angry', /angry|生气|气死|愤怒|发火|别闹|胡说|住口|闭嘴|可恶|过分|讨厌|不许|滚开/i],
  ['shy', /shy|害羞|脸红|羞涩|羞怯|不好意思|才没|才不|笨蛋|别看我/i],
  ['sad', /sad|难过|悲伤|伤心|失落|沮丧|委屈|叹气|抱歉|对不起|遗憾|呜呜|想哭|不开心/i],
  ['surprised', /surprised|惊讶|惊喜|震惊|吃惊|惊吓|吓了|什么[？！?!]|怎么可能|居然|竟然|[！？!?]{2}|^啊[？！?!]/i],
  ['happy', /happy|开心|高兴|欢快|微笑|大笑|笑着|哈哈|嘿嘿|太好|好耶|成功|谢谢|喜欢|好棒|真棒|太棒|耶[！!]/i],
  ['thinking', /thinking|思考|思索|疑惑|犹豫|沉思|沉吟|想想|好像|也许|难道|好奇|[?？]/i],
  ['neutral', /neutral|平静|普通|正常|默认|淡定|平淡/i],
]
const performance = {
  neutral: ['none', 'neutral'], happy: ['bounce', 'happy'], angry: ['shake', 'surprised'],
  sad: ['none', 'sad'], surprised: ['bounce', 'thinking'], shy: ['lean', 'happy'], thinking: ['nod', 'thinking'],
}

const classify = text => cues.find(([, pattern]) => pattern.test(text))?.[0]
const tag = /^[（(【\[]([^()（）【】\[\]]{1,20})[）)】\]]\s*/u
const endTag = /[（(【\[]([^()（）【】\[\]]{1,20})[）)】\]]$/u
const round = seconds => Math.round(seconds * 1000) / 1000

export const isNarrator = name => !name || /^(旁白|叙述|解说|画外音|narrator)$/i.test(name)

export function speakerLookup(cast) {
  const ids = new Set(cast.map(actor => actor.id))
  let nextActor = cast.length + 1
  return function findActor(name) {
    if (isNarrator(name)) return ''
    const known = cast.find(actor => actor.name === name)
    if (known) return known.id
    while (ids.has('actor-' + nextActor)) nextActor++
    const id = 'actor-' + nextActor++
    ids.add(id)
    cast.push({ id, name, description: '', color: colors[cast.length % colors.length], sprites: {} })
    return id
  }
}

export function parseScript(text, actors = []) {
  const cast = actors.map(actor => ({ ...actor, sprites: { ...actor.sprites } }))
  const findActor = speakerLookup(cast)
  const scenes = []
  let nextLine = 1
  function addScene(title) {
    const n = scenes.length + 1
    scenes.push({ id: 'scene-' + n, title: title || '第 ' + n + ' 幕', bg: '', lines: [] })
  }
  for (const raw of String(text ?? '').split(/\r\n?|\n/)) {
    const row = raw.trim().replace(/^[-*+]\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1')
    if (!row || /^(-{3,}|_{3,}|\x60{3}.*|\x60\[.*\]\x60)$/.test(row)) continue
    const heading = row.replace(/^#{1,6}\s*/, '').replace(/^【(.+)】$/, '$1')
    if (row.startsWith('#') || /^第\s*[0-9０-９零〇一二两三四五六七八九十百]+\s*[幕场章](?:$|[\s:：·—\-【])/.test(heading) || /^场景\s*[:：]/.test(heading)) {
      addScene(heading)
      continue
    }
    if (!scenes.length) addScene('')
    // Don't mistake time stamps or an ordinary sentence containing a colon for a speaker.
    const dialogue = row.match(/^([^：:，。！？!?、；;,]{1,42})[:：](?!\/\/)\s*(.*)$/u)
    let name = '', body = row, hint
    if (dialogue && !/^\d+$/.test(dialogue[1])) {
      const label = dialogue[1].trim()
      const suffix = label.match(endTag)
      name = label.replace(endTag, '').trim() || label.replace(/^【(.+)】$/, '$1')
      body = dialogue[2].trim()
      if (suffix && label !== suffix[0]) hint = classify(suffix[1])
      const prefix = body.match(tag)
      const prefixMood = prefix && classify(prefix[1])
      if (prefixMood) {
        hint = prefixMood
        body = body.slice(prefix[0].length)
      }
    }
    scenes.at(-1).lines.push({
      id: 'line-' + nextLine++, speaker: findActor(name), text: body,
      ...(hint ? { emotionHint: hint } : {}), locked: false, audio: '', audioDuration: 0,
    })
  }
  return autoDirect({ actors: cast, scenes })
}

export function lineSeconds(line, last) {
  const text = (line.text || '').trim()
  // Latin words take roughly two spoken syllables. Add reading pauses for punctuation.
  const units = [...text.replace(/[a-z]+(?:'[a-z]+)*/gi, 'aa').replace(/[\s\p{P}]/gu, '')].length
  const breaks = (text.match(/[，、。；：！？,.!?;:…—]+/g) || []).length
  const speech = line.audioDuration > 0 ? Number(line.audioDuration) : Math.max(1.1, units / 4.8 + breaks * .18)
  const tail = line.pause ?? (last ? .65 : /[…—]$/.test(text) ? .55 : .3)
  return round(speech + tail)
}

export function autoDirect(project, { force = false } = {}) {
  const scenes = project.scenes.map(scene => {
    const speakers = new Set(scene.lines.map(line => line.speaker).filter(Boolean))
    let previous
    const lines = scene.lines.map((line, index) => {
      if (line.locked && !force) {
        previous = { ...line }
        return previous
      }
      const last = index === scene.lines.length - 1
      const emotion = line.emotionHint || classify(line.text) || 'neutral'
      const [gesture, response] = performance[emotion] || performance.neutral
      const repeat = previous?.speaker === line.speaker
      const accent = ['angry', 'surprised', 'shy', 'sad'].includes(emotion)
      const shot = !line.speaker || index === 0 ? 'wide'
        : (accent || (last && emotion !== 'neutral')) && previous.shot !== 'close' ? 'close' : 'medium'
      const motion = !line.speaker || (repeat && previous.motion === gesture) ? 'none' : gesture
      const reaction = line.speaker && speakers.size > 1 ? response : ''
      const { direction, pause, ...base } = line
      previous = { ...base, emotion, motion, shot, reaction, duration: Math.min(900, lineSeconds(base, last)) }
      return previous
    })
    return { ...scene, lines }
  })
  return { ...project, scenes }
}

export function timeline(project) {
  const entries = []
  let duration = 0
  project.scenes.forEach((scene, sceneIndex) => {
    scene.lines.forEach((line, lineIndex) => {
      const start = duration
      if (Number.isFinite(line.duration) && line.duration > 0) duration = round(start + line.duration)
      entries.push({ scene, line, sceneIndex, lineIndex, start, end: duration })
    })
  })
  return { entries, duration }
}

export function audit(project) {
  const actors = new Set(project.actors.map(actor => actor.id))
  const issues = []
  const { entries } = timeline(project)
  if (!entries.length) issues.push({ level: 'error', lineId: '', message: '请先添加台词或旁白' })
  for (const { line } of entries) {
    const error = message => issues.push({ level: 'error', lineId: line.id, message })
    if (!line.text?.trim()) error('台词为空')
    if (line.speaker && !actors.has(line.speaker)) error('找不到说话角色')
    if (!(Number.isFinite(line.duration) && line.duration > 0)) error('时长必须大于零')
    if (line.audioDuration > line.duration) error('配音长于镜头，请延长时长')
    if ([...(line.text || '')].length > 52) {
      issues.push({ level: 'warning', lineId: line.id, message: '台词过长，建议分成两句' })
    }
  }
  return issues
}
