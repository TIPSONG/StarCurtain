import { audit } from './director.mjs'
import { prepareStage } from './stage.mjs'
import { visibleListeners, picture, emotions, shots, motions } from './shared.mjs'

// These are checks on the actual stage plan, not guesses about the story.
export function screen(project) {
  const {entries,duration} = prepareStage(project)
  const notes = audit(project).map(({lineId,message})=>({lineId,issue:message,suggestion:''}))
  const missing = new Set()
  let closes = 0, repeats = 0, last
  for (const entry of entries) {
    const {line,actor} = entry
    const add = (issue,suggestion) => notes.push({lineId:line.id,issue,suggestion})
    if (!entry.lineIndex) { closes=0; repeats=0; last=null }
    closes = line.shot==='close' ? closes+1 : 0
    repeats = line.motion!=='none' && last?.motion===line.motion ? repeats+1 : 1
    if (closes===3) add('连续三个特写','确认这里需要持续强调人物，或留一个中景看双方的反应。')
    if (repeats===3) add('连续三句使用「'+motions[line.motion]+'」','只在转折句保留动作，试读一下节奏。')
    if (line.motion!=='none' && !picture(actor) && !missing.has(line.speaker)) {
      missing.add(line.speaker)
      add((actor?.name||'旁白')+'没有可执行动作的立绘','可以补图，或改用停顿来表达节奏。')
    }
    const listeners = visibleListeners(entry)
    if (line.reaction && !listeners.length) {
      if (entry.portraits.some(p=>!p.active))
        add('说话人特写遮住了听者反应','改用中景，或把反应放到对方接话时。')
      else add('画面中没有听者立绘','检查本场听者的立绘，或清除这句的听者反应。')
    }
    for (const [a,mood] of [[actor,line.emotion],...listeners.map(a=>[a,line.reaction])]) {
      if (!mood || !picture(a) || a.sprites[mood]) continue
      const key = a.id+'|'+mood
      if (missing.has(key)) continue
      missing.add(key)
      add(a.name+'缺少「'+emotions[mood]+'」表情','舞台会沿用现有立绘，检查情绪是否仍能传达。')
    }
    last = line
  }
  return {entries,duration,notes}
}

export function cueText(entry) {
  const {line} = entry
  const reaction = line.reaction && '听者'+emotions[line.reaction]+(visibleListeners(entry).length?'':'（画面不可见）')
  return [shots[line.shot],emotions[line.emotion],motions[line.motion],reaction,
    line.pause!=null && '停顿 '+line.pause+' 秒',+line.duration.toFixed(2)+' 秒'].filter(Boolean).join(' · ')
}

// Only the selected proposals are shown to the reviewer or committed.
// The full proposal remains available for comparing again when returning.
export function selectedPreview(project, original, ids) {
  if (!ids) return project
  const selected = new Set(ids)
  const before = new Map(original.scenes.flatMap(s=>s.lines.map(l=>[l.id,l])))
  return {...project,scenes:project.scenes.map(s=>({...s,lines:s.lines.map(l=>selected.has(l.id)?l:before.get(l.id))}))}
}
