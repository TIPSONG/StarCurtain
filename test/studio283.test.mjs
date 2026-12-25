import test from 'node:test'
import assert from 'node:assert/strict'
import { validate } from '../project.mjs'
import { import283 } from '../public/studio283.mjs'
import { bindRecording } from '../public/dubbing.mjs'

const envelope = (lines, meta = {}) => ({
  format: 'scproj', formatVersion: 2, meta: { id: 'sky', title: 'Sky', titleZh: '夜空', ...meta }, lines,
})
function convert(input, actors) {
  const result = import283(input, actors)
  validate({ id: 'demo', ...result })
  return result
}

test('283 merged projects preserve scene boundaries, translated dialogue and local actors', () => {
  const cast = [{ id: 'actor-1', name: '小音', color: '#765432', sprites: {}, voiceId: 'local' }]
  const scene = { 'x-sceneId': 'start', 'x-sceneTitle': '登山' }
  const input = envelope([
    { bg: '../../other.png', textFrame: 'off', _meta: scene },
    { speaker: '音', text: '……', charLabel: 'oto', _meta: { ...scene, 'x-beatId': 'b1', zh: '你在想什么？' } },
    { speaker: 'プロデューサー', text: '我在想\n晚饭吃什么。', _meta: { ...scene, 'x-beatId': 'b2' } },
    { speaker: '音', charLabel: 'oto', voice: 'https://media.invalid/audio', _meta: {
      'x-sceneId': 'end', 'x-sceneTitle': '下山', speakerZh: '小音', zh: '那就下山吧。',
      'x-emotion': 'tsun', surfaceEmotion: 'joy_bright', stageAction: 'lean_close',
    } },
  ])
  const before = structuredClone(input)
  const result = convert(input, cast)
  assert.deepEqual(input, before)
  assert.equal(result.title, '夜空')
  assert.deepEqual(result.scenes.map(s => s.title), ['登山', '下山'])
  assert.deepEqual(result.actors.map(a => a.name), ['小音', '制作人'])
  assert.deepEqual(result.actors[0], cast[0])
  assert.notEqual(result.actors[0].sprites, cast[0].sprites)
  const [a, b, c] = result.scenes.flatMap(s => s.lines)
  assert.equal(a.ja, '……')
  assert.equal(a.text, '你在想什么？')
  assert.equal(a.speaker, cast[0].id)
  assert.equal(c.speaker, a.speaker)
  assert.equal(b.text, '我在想\n晚饭吃什么。')
  assert.deepEqual([c.emotion, c.shot, c.motion], ['angry', 'close', 'lean'])
  assert.doesNotMatch(JSON.stringify(result), /other\.png|media\.invalid/)
})

test('283 timing uses seconds for dur, milliseconds for takes and pauses, including explicit zero', () => {
  const input = envelope([
    { speaker: '你', text: '几点了？', dur: 1.75, _meta: { 'x-beatId': 'a', 'x-beatTitle': '钟声' } },
    { speaker: '雨', text: '刚过七点。', dur: 3, charAnim1: 'yes', charAnim2: 'face_shy2', _meta: {
      'x-postGapMs': 0, takeSelected: 'b', takes: [{ id: 'a', durationMs: 400 }, { id: 'b', durationMs: 1250 }],
    } },
    { speaker: 'off', text: '铃响了。', dur: 1, _meta: {
      'x-beatId': 'b', 'x-beatTitle': '出发', holdMs: 900, 'x-postGapMs': 300,
    } },
  ], { 'x-postGapMs': 250 })
  const result = convert(input)
  assert.deepEqual(result.scenes.map(s => s.title), ['钟声', '出发'])
  const [a, b, c] = result.scenes.flatMap(s => s.lines)
  assert.deepEqual([a.duration, b.duration, c.duration], [2, 1.25, 1.9])
  assert.equal(b.audioDuration, 0)
  assert.equal(b.audio, '')
  assert.equal(b.emotion, 'shy')
  assert.equal(b.motion, 'nod')
  assert.equal(c.speaker, '')
  bindRecording(b, { name: 'fresh.wav', audioDuration: 2 })
  assert.equal(b.duration, 2)
  bindRecording(c, { name: 'new.wav', audioDuration: 3 })
  assert.equal(c.duration, 3.9)
})

test('283 bare arrays handle translations, stage-only cues, branches and thought metadata', () => {
  const result = convert([
    { speakerZh: '你', zh: '下一站？', textCtrl: 'p' },
    { select: '东', nextLabel: 'east' }, { select: '西', nextLabel: 'west' },
    { charLabel: 'guide', charEffect: { type: 'from' } },
    { charLabel: 'guide', charScale: .75, text: '往东。', _meta: { surfaceEmotion: 'surprise_wide' } },
    { charLabel: 'guide', text: '没记错吧。', _meta: { 'x-innerMonologue': true } },
  ])
  const lines = result.scenes[0].lines
  assert.equal(lines.length, 3)
  assert.deepEqual([lines[1].emotion, lines[1].shot], ['surprised', 'wide'])
  assert.equal(lines[2].kind, 'thought')
  assert.match(lines[2].direction, /内心独白/)
  assert.equal(result.warnings.filter(w => w.includes('分支')).length, 1)
})

test('283 rejects invalid input and external package manifests without loading files', () => {
  assert.throws(() => import283({ format: 'scpack', stories: [{ file: '../untrusted.json' }] }), /stories/)
  assert.throws(() => import283([{ speaker: '你', text: 'Hi' }]), /标记/)
  assert.throws(() => import283(envelope([{ text: '你' }, { text: {} }])), /格式无效/)
  assert.throws(() => import283({ ...envelope([]), formatVersion: 3 }), /v2/)
  assert.throws(() => import283(envelope([{ textFrame: 'off' }])), /没有找到/)
  assert.throws(() => import283(envelope([{ text: '好', dur: 901 }])), /900/)
  assert.throws(() => import283(envelope([{ text: '好'.repeat(2001) }])), /2000/)
  assert.throws(() => import283(envelope(Array(5001).fill({ text: '好。' }))), /5000/)
})

test('283 explicit narration stays off-stage and extended holds survive the timeline', () => {
  const result = convert(envelope([
    { text: '钟声。', speaker: '', charLabel: 'rain', dur: 1.5, _meta: { holdMs: 3000 } },
    { text: '你听见了吗？', charLabel: 'rain', charAnim1: 'no' },
    { text: '听见了。', speaker: '你' },
  ], { characters: { rain: { nameZh: '雨' } } }))
  const [first, second] = result.scenes[0].lines
  assert.equal(first.speaker, '')
  assert.equal(first.duration, 4.5)
  assert.equal(first.pause, 2)
  assert.ok(result.warnings.some(w => w.includes('2 秒')))
  assert.equal(second.speaker, result.actors.find(a => a.name === '雨').id)
  assert.equal(second.motion, 'shake')
})
