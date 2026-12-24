import test from 'node:test'
import assert from 'node:assert/strict'
import { parseScript, autoDirect, timeline, audit } from '../public/director.mjs'

test('Chinese scripts reuse cast and recognize headings, speakers and narration', () => {
  const cast = [{ id: 'actor-2', name: '阿雪', sprites: { happy: 'smile.png' }, scale: 1.3 }]
  const project = parseScript([
    '# 车站', '第一场雪落了。', '- **阿雪**（开心）：车来了！', '言 : (thinking) 还有一班吗？',
    '## 【车内】', '旁白：广播响了。', '阿雪：下一站：终点。',
    '第三幕·到站', '18:30，检票结束。', '言：明天见。',
  ].join('\r\n'), cast)
  assert.deepEqual(project.scenes.map(s => s.title), ['车站', '车内', '第三幕·到站'])
  assert.equal(cast.length, 1)
  assert.deepEqual(project.actors[0], cast[0])
  assert.notEqual(project.actors[0].sprites, cast[0].sprites)
  assert.equal(project.actors[1].name, '言')
  const other = project.actors[1].id
  assert.notEqual(other, cast[0].id)
  const lines = project.scenes.flatMap(s => s.lines)
  assert.deepEqual(lines.map(l => l.speaker), ['', 'actor-2', other, '', 'actor-2', '', other])
  assert.equal(new Set(lines.map(l => l.id)).size, lines.length)
  assert.equal(lines[2].text, '还有一班吗？')
  assert.equal(lines[4].text, '下一站：终点。')
  assert.deepEqual(audit(project), [])
})

test('explicit cues survive redirection, gestures vary with turn-taking and reset per scene', () => {
  const project = parseScript('甲（开心）：对不起。\n甲：哈哈哈！\n乙：可恶！\n甲：怎么可能？\n## B\n乙：嗯？')
  const [first, second, third, fourth, solo] = timeline(project).entries.map(e => e.line)
  assert.equal(first.emotion, 'happy')
  assert.equal(first.shot, 'wide')
  assert.equal(first.motion, 'bounce')
  assert.equal(second.motion, 'none')
  assert.equal(third.emotion, 'angry')
  assert.equal(third.reaction, 'surprised')
  assert.equal(third.shot, 'close')
  assert.equal(fourth.emotion, 'surprised')
  assert.equal(fourth.shot, 'medium')
  assert.equal(solo.shot, 'wide')
  assert.equal(solo.reaction, '')
  assert.deepEqual(autoDirect(project), project)
})

test('locks and extras survive, measured speech has a tail, only explicit force bypasses a lock', () => {
  const project = { title: '站台', ...parseScript('甲：太棒了。\n乙：好。') }
  const [a, b] = project.scenes[0].lines
  Object.assign(a, { locked: true, duration: 7.7, emotion: 'sad', shot: 'close', notes: '保持' })
  Object.assign(b, { audio: 'test.wav', audioDuration: 5.15, notes: '重拍' })
  const before = structuredClone(project)
  const result = autoDirect(project)
  assert.deepEqual(project, before)
  assert.equal(result.title, project.title)
  assert.deepEqual(result.scenes[0].lines[0], a)
  assert.deepEqual(result.scenes[0].lines[1], { ...b, duration: 5.8 })
  assert.deepEqual(audit(result), [])
  const redone = autoDirect(result, { force: true }).scenes[0].lines[0]
  assert.equal(redone.emotion, 'happy')
  assert.equal(redone.locked, true)
})

test('timeline tracks line references and contiguous millisecond boundaries across scenes', () => {
  const project = parseScript('旁白：一\n二\n第二幕\n三')
  const lines = project.scenes.flatMap(s => s.lines)
  lines.forEach((line, i) => line.duration = [1.1, 2.2, 3.3][i])
  const { entries, duration } = timeline(project)
  assert.equal(duration, 6.6)
  assert.deepEqual(entries.map(({ sceneIndex, lineIndex, start, end }) => [sceneIndex, lineIndex, start, end]),
    [[0, 0, 0, 1.1], [0, 1, 1.1, 3.3], [1, 0, 3.3, 6.6]])
  assert.equal(entries[2].line, lines[2])
  assert.equal(entries[2].scene, project.scenes[1])
})

test('audit localizes broken data without requiring images or speech', () => {
  assert.equal(audit(parseScript('  '))[0].level, 'error')
  const project = parseScript('甲：\n旁白：' + '很长'.repeat(40) + '\n乙：好。\n乙：好。')
  const [a, b, c, d] = project.scenes[0].lines
  a.speaker = 'missing'
  c.audioDuration = 60
  d.duration = NaN
  assert.ok(Number.isFinite(timeline(project).duration))
  assert.deepEqual(audit(project).map(x => [x.lineId, x.level]), [
    [a.id, 'error'], [a.id, 'error'], [b.id, 'warning'], [c.id, 'error'], [d.id, 'error'],
  ])
})
