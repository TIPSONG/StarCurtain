import test from 'node:test'
import assert from 'node:assert/strict'
import { parseScript } from '../public/director.mjs'
import { screen, selectedPreview, cueText } from '../public/screening.mjs'

function scene() {
  const p=parseScript('# 桥上\n你：等车？\n夏：等人。\n你：等谁？\n夏：等你。\n# 桥下\n你：走吧。')
  for (const actor of p.actors) actor.sprites={neutral:actor.id+'.png'}
  for (const s of p.scenes) for (const line of s.lines)
    Object.assign(line,{emotion:'neutral',reaction:'',motion:'nod',shot:'close'})
  return p
}

test('screen checks actual visibility, not just the selected shot',()=>{
  const p=scene(), line=p.scenes[0].lines[0]
  line.reaction='happy'
  const close=screen(p)
  assert.ok(close.notes.some(n=>n.lineId===line.id && n.issue.includes('特写遮住')))
  assert.match(cueText(close.entries[0]),/画面不可见/)
  line.shot='medium'
  const medium=screen(p)
  assert.ok(medium.notes.some(n=>n.lineId===line.id && n.issue.includes('缺少「开心」')))
  assert.doesNotMatch(cueText(medium.entries[0]),/画面不可见/)
  p.actors[1].sprites={}
  line.shot='close'
  const alone=screen(p).notes.filter(n=>n.lineId===line.id)
  assert.deepEqual(alone.map(n=>n.issue),['画面中没有听者立绘'])
})

test('repeated cues warn once per run, respect scene cuts and leave the source intact',()=>{
  const p=scene()
  const before=structuredClone(p)
  const report=screen(p)
  assert.deepEqual(report.notes.map(n=>n.lineId),['line-3','line-3'])
  assert.deepEqual(p,before)
  const next=structuredClone(p)
  for (const s of next.scenes) for(const l of s.lines) l.motion='none'
  const mixed=selectedPreview(next,p,['line-2'])
  assert.deepEqual(mixed.scenes[0].lines.map(l=>l.motion),['nod','none','nod','nod'])
  assert.equal(screen(mixed).notes.length,1)
  assert.deepEqual(mixed.scenes[1],before.scenes[1])
  assert.deepEqual(selectedPreview(next,p,[]),p)
  assert.deepEqual(p,before)
})
