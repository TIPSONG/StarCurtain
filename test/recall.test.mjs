import test from 'node:test'
import assert from 'node:assert/strict'
import { importEidolon, selectMemories } from '../public/recall.mjs'

const memory = {
  id: 'a', source_character_id: 'lan', source_character_name: '阿岚',
  conversation: null, text: '你在巷口经营花店。', created_at: '2026-01-10T12:00:00+00:00',
  superseded_by: null,
}

test('Eidolon data.json keeps active facts and their sources without carrying other categories', () => {
  const input = {
    memories: [
      { ...memory, id: 'old', superseded_by: 0, text: '过期内容' },
      { ...memory, id: 0 }, { ...memory, id: 1 },
      { ...memory, id: 2, source_character_name: null, text: '休息日\r\n去看海。' },
    ],
    get conversations() { throw new Error('unexpected access') },
    get profile() { throw new Error('unexpected access') },
  }
  const { memories, warnings } = importEidolon(input)
  assert.deepEqual(memories, ['【告知对象：阿岚】你在巷口经营花店。', '【告知对象：lan】休息日 去看海。'])
  assert.equal(warnings.length, 2)
  assert.doesNotMatch(JSON.stringify(warnings), /过期内容|花店/)
  assert.deepEqual(selectMemories(memories, '阿岚来访'), [memories[0]])
  assert.deepEqual(selectMemories(memories, '去看海吧'), [memories[1]])
  assert.deepEqual(selectMemories(memories, '象'), [])
})

test('invalid or empty Eidolon inputs are explicit, and the newest 500 fit the project', () => {
  assert.throws(() => importEidolon({ counts: { memories: 3 } }), /data.json/)
  assert.throws(() => importEidolon({ memories: 'not an array' }), /data.json/)
  assert.ok(importEidolon({ memories: [] }).warnings.length)
  const rows = Array.from({ length: 502 }, (_, id) => ({ ...memory, id, text: String(id) }))
  const { memories, warnings } = importEidolon({ memories: [
    ...rows, null, { text: '没有来源' }, { ...memory, text: '   ' }, { ...memory, text: '长'.repeat(201) },
  ] })
  assert.equal(memories.length, 500)
  assert.equal(memories[0], '【告知对象：阿岚】2')
  assert.equal(memories.at(-1), '【告知对象：阿岚】501')
  assert.match(warnings.join(' '), /4 条.*500 条/)
})

test('Chinese recall ranks shared themes ahead of name-only matches and keeps ties stable', () => {
  const facts = Object.freeze(['阿岚的围巾', '阿岚的背包', '花店的钥匙在阿岚手里', '花店的钥匙在阿岚手里', '猫睡了'])
  assert.deepEqual(selectMemories(facts, '阿岚去花店'), [facts[2], facts[0], facts[1]])
  assert.deepEqual(selectMemories(facts, '阿岚去花店', 1), [facts[2]])
  assert.deepEqual(selectMemories(facts, '猫'), [facts[4]])
  assert.deepEqual(selectMemories(facts, '桥下看星星'), [])
  const many = Array.from({ length: 9 }, (_, i) => '阿岚的围巾' + i)
  assert.deepEqual(selectMemories(many, '阿岚'), many.slice(0, 6))
})

test('mixed-language recall normalizes width and case without matching partial words', () => {
  const facts = ['ＡＲＩＡ喜欢蓝莓', 'Maria要走了']
  assert.deepEqual(selectMemories(facts, 'Aria到了'), [facts[0]])
  assert.deepEqual(selectMemories(facts, '蓝莓'), [facts[0]])
  assert.deepEqual(selectMemories(facts, '你'), [])
  assert.deepEqual(selectMemories(facts, ''), [])
  assert.deepEqual(selectMemories(facts, 'ARIA', 0), [])
  assert.deepEqual(selectMemories([], 'ARIA'), [])
})
