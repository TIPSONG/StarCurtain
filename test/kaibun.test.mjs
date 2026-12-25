import test from 'node:test'
import assert from 'node:assert/strict'
import { importKaibun } from '../public/kaibun.mjs'
import { audit, autoDirect } from '../public/director.mjs'
import { validate } from '../project.mjs'

const exchange = () => ({
  format: 'kaibun-script-v1',
  title: '雨后',
  cast: ['luna'],
  guests: [{ id: 'guest_1', name: '站务员' }],
  scenes: [
    {
      place: '车站', direction: '看向站台尽头。', transition: 'cut',
      lines: [
        { speaker: 'luna', ja: '待ってくれる？', zh: '（轻声）你会等我吗？', emotion: 'shy', onstage: ['luna'], focus: ['luna'] },
        { speaker: 'producer', ja: 'もちろん。', zh: '当然。', emotion: 'calm', actor_states: { luna: { emotion: 'happy' } } },
      ],
    },
    {
      place: '车内',
      lines: [{ speaker: 'guest_1', ja: '出発します。', zh: '请注意：\n即将发车。', emotion: 'thinking' }],
    },
  ],
})

test('Kaibun standard JSON maps actors, explicit emotion, focus and listener cues without reparsing dialogue', () => {
  const actors = [{ id: 'actor-1', name: 'luna', sprites: {}, voiceId: 'local', color: '#efefef' }]
  const input = exchange()
  const original = structuredClone(input)
  const result = importKaibun(input, actors)
  validate({ id: 'sample', ...result })
  assert.deepEqual(audit(result), [])
  assert.deepEqual(input, original)
  assert.equal(actors.length, 1)
  assert.notEqual(result.actors[0].sprites, actors[0].sprites)
  assert.deepEqual(result.actors.map(a => a.name), ['luna', '制作人', '站务员'])
  assert.equal(result.actors[0].voiceId, 'local')
  assert.equal(result.title, input.title)
  assert.deepEqual(result.scenes.map(s => s.title), ['车站', '车内'])
  const [first, reply] = result.scenes[0].lines
  assert.equal(first.speaker, 'actor-1')
  assert.equal(first.text, input.scenes[0].lines[0].zh)
  assert.equal(first.ja, '待ってくれる？')
  assert.equal(first.direction, '看向站台尽头。')
  assert.equal(first.emotion, 'shy')
  assert.equal(first.shot, 'close')
  assert.equal(reply.speaker, result.actors[1].id)
  assert.equal(reply.reaction, 'happy')
  assert.equal(autoDirect(result).scenes[0].lines[1].emotion, 'neutral')
  assert.equal(result.scenes[1].lines[0].text, '请注意：\n即将发车。')
})

test('Kaibun story response reads outline and resolved poses, ignoring foreign media and identifiers', () => {
  const { scenes, cast, guests } = exchange()
  const [scene, next] = scenes
  Object.assign(next, { transition: 'pause', transition_length: 'long' })
  scene.lines[1].id = '0-1'
  scene.line_transitions = { '0-1': 'pause' }
  delete scene.direction
  scene.bg = 'foreign.png'
  const reply = scene.lines[1]
  delete reply.actor_states
  Object.assign(reply, {
    audio: 'https://example.invalid/foreign.mp3', voiceId: 'foreign',
    shot: { cast: ['luna'], poses: { luna: { mood: 'surprised' } } },
  })
  const result = importKaibun({ id: 'foreign', title: '雨后', outline: { cast, guests, scenes: [{ direction: '停顿。' }] }, scenes })
  validate({ id: 'sample', ...result })
  assert.equal(result.scenes[0].lines[0].direction, '停顿。')
  assert.equal(result.scenes[0].lines[1].reaction, 'surprised')
  assert.equal(result.scenes[0].lines[0].pause, .4)
  assert.equal(result.scenes[0].lines[1].pause, 1.4)
  assert.equal(result.scenes[0].lines[1].duration, 2.5)
  assert.notEqual(result.scenes[0].lines[1].id, '0-1')
  assert.equal(result.actors.at(-1).name, '站务员')
  assert.doesNotMatch(JSON.stringify(result), /foreign/)
})

test('kaibun_get_scene_script accepts MCP scene rows and signals lossy chorus conversion', () => {
  const result = importKaibun({
    story_id: 'abc', scene_index: 1, title: '小巷',
    lines: [
      { speaker: 'luna', speakers: ['luna', 'sol'], visible: ['luna', 'sol'], ja: '誰？', zh: '是谁？', emotion: 'surprised' },
      { speaker: 'producer', ja: '僕だよ。', zh: '是我。', emotion: 'happy', auto_poses: { luna: { mood: 'calm' } },
        line_transition: { transition: 'pause', duration: 'medium' } },
      { speaker: 'luna', kind: 'thought', ja: 'よかった。', zh: '太好了。', emotion: 'happy' },
    ],
  })
  validate({ id: 'sample', ...result })
  const [scene] = result.scenes
  assert.equal(scene.title, '第 2 幕')
  assert.equal(scene.lines[0].shot, 'wide')
  assert.equal(scene.lines[0].pause, .8)
  assert.equal(scene.lines[1].reaction, 'neutral')
  assert.equal(scene.lines[2].kind, 'thought')
  assert.match(scene.lines[2].direction, /内心独白/)
  assert.match(result.warnings.join(''), /齐声/)
})

test('Kaibun rejects mismatched formats, bad speaker IDs and incomplete lines with locations', () => {
  assert.throws(() => importKaibun({ ...exchange(), format: 'other' }), /格式/)
  assert.throws(() => importKaibun({ scenes: [] }), /scenes/)
  for (const [key, value] of [['zh', '   '], ['ja', null], ['emotion', 'constructor'], ['speaker', 'unknown']]) {
    const doc = exchange()
    doc.scenes[0].lines[1][key] = value
    assert.throws(() => importKaibun(doc), new RegExp('第 1 幕第 2 句.*' + key))
  }
})
