import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { author, authorStep, modelConfig } from '../author.mjs'
import { parseScript } from '../public/director.mjs'
import { validate } from '../project.mjs'

function template() {
  const project = {
    ...parseScript('# 花店\n阿岚：你回来啦。\n店长（害羞）：来拿钥匙。\n阿岚：给你。\n# 后院\n旁白：风停了。'),
    id:'draft', revision:'r1', title:'旧稿', narratorVoiceId:'narrator',
    memories:['【告知对象：阿岚】花店周三休息。', '仓库钥匙挂在门后。', '周末去海边。'],
  }
  Object.assign(project.actors[0], { description:'习惯用反问表达关心。', voiceId:'voice-a' })
  project.scenes[0].backdrop = 'sunset'
  project.scenes[0].lines[0].locked = true
  return validate(project)
}
const write = { id:'draft', revision:'r1', mode:'write', idea:'花店休息日', standIn:'店长', count:2 }
const direct = { id:'draft', revision:'r1', mode:'direct', sceneId:'scene-1' }
const outline = { title:'迟到的花', scenes:[
  { title:'花店', beat:'店长忽然回来' }, { title:'门口', beat:'两人想起昨天的约定' },
] }
const cue = { emotion:'thinking', motion:'nod', shot:'medium', reaction:'happy', pause:0.45, direction:'稍停后点头。' }
const first = { lines:[
  { ...cue, speaker:'店长', text:'仓库钥匙呢？' }, { ...cue, speaker:'阿岚', text:'又找不到了？' },
] }
const second = { lines:[
  { ...cue, speaker:'旁白', text:'脚步停在门口。' }, { ...cue, speaker:'阿岚', text:'昨天的花还没送呢。' },
] }
const directions = { lines:[
  { ...cue, id:'line-3', motion:'lean' }, { ...cue, id:'line-2' },
] }
const context = step => JSON.parse(step.messages[1].content)

test('writing selects memories only by opt-in, carries preceding dialogue and retains template assignments', () => {
  const source = template(), before = structuredClone(source)
  const step = (...replies) => authorStep(source, { ...write, useMemories:true, replies })
  const prompt = authorStep(source, write)
  assert.equal(prompt.memoryCount, 0)
  assert.deepEqual(context(prompt).memories, [])
  assert.deepEqual(context(authorStep(source, { ...write, useMemories:'true' })).memories, [])
  assert.deepEqual(context(prompt).cast[0], { name:'阿岚', description:source.actors[0].description })
  assert.doesNotMatch(JSON.stringify(prompt.messages), /voice-a|周末去海边/)
  assert.deepEqual(context(step()).memories, [source.memories[0]])
  const act1 = step(outline)
  assert.deepEqual(act1.outline, outline)
  assert.equal(context(act1).current, 1)
  assert.deepEqual(context(act1).previous, [])
  const act2 = context(step(outline, first))
  assert.equal(act2.current, 2)
  assert.deepEqual(act2.previous, ['店长：仓库钥匙呢？', '阿岚：又找不到了？'])
  assert.ok(act2.memories.includes(source.memories[1]))
  assert.ok(!act2.memories.includes(source.memories[2]))
  const { project } = step(JSON.stringify(outline), first, second)
  assert.equal(project.title, outline.title)
  assert.equal(project.scenes[0].backdrop, 'sunset')
  assert.deepEqual(project.actors, source.actors)
  assert.equal(project.narratorVoiceId, 'narrator')
  assert.deepEqual(project.scenes.flatMap(s => s.lines.map(l => l.id)), ['line-1','line-2','line-3','line-4'])
  assert.equal(project.scenes[1].lines[0].speaker, '')
  assert.equal(project.scenes[0].lines[0].direction, cue.direction)
  validate({ ...project, id:'new' })
  assert.deepEqual(source, before)
})

test('a stand-in must exchange lines with another speaker in the same scene', () => {
  const source = template()
  const act = (...speakers) => ({ lines:speakers.map(speaker => ({ ...cue, speaker, text:'我还在。' })) })
  const finish = (a,b) => authorStep(source, { ...write, replies:[outline,a,b] })
  for (const a of [act('旁白','店长'), act('店长','店长'), act('店长','旁白','阿岚'), act('你','阿岚')]) {
    assert.throws(() => finish(a, act('阿岚','旁白')), /应答/)
  }
  assert.throws(() => authorStep(source, { ...write, standIn:'旁白' }), /旁白/)
  for (const standIn of ['画外音','Narrator','小文（我）','甲：乙'])
    assert.throws(() => authorStep(source, { ...write, standIn }), /旁白|角色名/)
  assert.ok(finish(second, act('阿岚','店长')).project)
})

test('direction uses IDs, respects locks and hints, and cannot replace text, voice files or speakers', () => {
  const source = template()
  Object.assign(source.scenes[0].lines[1], { audio:'voice.wav', audioDuration:4.1 })
  const before = structuredClone(source)
  const request = authorStep(source, direct)
  assert.equal(context(request).lines[0].locked, true)
  assert.equal(context(request).lines[1].seconds, 4.1)
  assert.doesNotMatch(JSON.stringify(request), /voice\.wav/)
  const reply = structuredClone(directions)
  Object.assign(reply.lines[1], { text:'被改写', audio:'other.mp3', speaker:'other', duration:100, locked:true })
  const { project } = authorStep(source, { ...direct, replies:[reply] })
  const [locked, voiced, other] = project.scenes[0].lines
  assert.deepEqual(locked, before.scenes[0].lines[0])
  assert.deepEqual(voiced, {
    ...before.scenes[0].lines[1], ...cue, emotion:'shy', duration:4.55,
  })
  assert.equal(other.motion, 'lean')
  assert.deepEqual(project.scenes[1], before.scenes[1])
  assert.deepEqual(source, before)
})

test('malformed model output, omitted cues, wrong IDs and invalid ranges fail before application', () => {
  const source = template()
  const run = reply => authorStep(source, { ...direct, replies:[reply] })
  for (const id of ['line-1','line-3','unknown']) {
    assert.throws(() => run({ lines:[directions.lines[0], { ...cue, id }] }), /ID/)
  }
  assert.throws(() => run({ lines:[] }), /分镜/)
  assert.throws(() => run('{"lines":'), /JSON/)
  assert.throws(() => run('[]'), /JSON/)
  for (const bad of [{ pause:-1 }, { pause:2.1 }, { shot:'foo' }, { motion:'unknown' }, { direction:'' }]) {
    assert.throws(() => run({ lines:[directions.lines[0], { ...directions.lines[1], ...bad }] }))
  }
  assert.throws(() => authorStep(source, { ...write, replies:[{ ...outline, scenes:[] }] }), /大纲/)
  for (const invalid of ['非 JSON', '', null]) {
    assert.throws(() => authorStep(source, { ...write, replies:[outline,invalid] }), /JSON/)
  }
  source.scenes[0].lines.forEach(l => l.locked = true)
  assert.throws(() => authorStep(source, direct), /解锁/)
})

// The test process owns a loopback provider and an in-memory project store.
async function fixture(t) {
  const requests = [], saved = [], source = template()
  const provider = { reply:outline, status:200 }
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const part of req) body += part
    requests.push({ key:req.headers.authorization, method:req.method, ...JSON.parse(body) })
    provider.beforeResponse?.()
    res.writeHead(provider.status, { 'Content-Type':'application/json' })
    const content = typeof provider.reply === 'string' ? provider.reply : JSON.stringify(provider.reply)
    res.end(JSON.stringify({ choices:[{ message:{ content } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const settings = {
    STUDIO_AI_URL:'http://127.0.0.1:' + server.address().port + '/chat/completions',
    STUDIO_AI_MODEL:'fixture', STUDIO_AI_KEY:'test-key',
  }
  for (const [key, value] of Object.entries(settings)) {
    const prior = process.env[key]
    t.after(() => { if (prior == null) delete process.env[key]; else process.env[key] = prior })
    process.env[key] = value
  }
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const store = {
    validate, readProject:() => structuredClone(source),
    saveProject:project => { saved.push(project); return { ...project, revision:'saved' } },
  }
  return { source, provider, requests, saved, run:(input, signal = AbortSignal.timeout(5000)) => author(input, store, signal) }
}

test('only explicit confirmation contacts the model, interrupted writes replay completed steps and save separately', async t => {
  const { provider, requests, saved, run } = await fixture(t)
  assert.doesNotMatch(JSON.stringify(modelConfig()), /test-key/)
  for (const confirm of [undefined, false, 'true', 1]) {
    assert.ok((await run({ ...write, confirm })).messages)
  }
  await assert.rejects(run({ ...write, confirm:true, apply:true }), /分开/)
  await assert.rejects(run({ ...write, apply:true }), /完成/)
  assert.equal(requests.length, 0)
  const replies = []
  const next = () => run({ ...write, confirm:true, replies })
  replies.push((await next()).reply)
  assert.deepEqual(replies, [outline])
  assert.equal(requests[0].method, 'POST')
  assert.equal(requests[0].key, 'Bearer test-key')
  assert.equal(requests[0].model, 'fixture')
  assert.equal(requests[0].stream, false)
  assert.deepEqual(context(requests[0]).memories, [])
  provider.reply = first
  replies.push((await next()).reply)
  provider.status = 503
  await assert.rejects(next(), /HTTP 503/)
  assert.equal(saved.length, 0)
  provider.status = 200
  provider.reply = second
  const ready = await next()
  assert.equal(requests.length, 4)
  assert.equal(context(requests[2]).current, 2)
  assert.deepEqual(requests[3].messages, requests[2].messages)
  assert.equal(ready.project.title, outline.title)
  assert.equal(saved.length, 0)
  replies.push(ready.reply)
  const applied = await run({ ...write, replies, apply:true })
  assert.equal(applied.project.revision, 'saved')
  assert.notEqual(applied.project.id, write.id)
  assert.equal(saved.length, 1)
  assert.equal(requests.length, 4)
})

test('bad model JSON and stale revisions before and during requests never write the project', async t => {
  const { source, provider, saved, requests, run } = await fixture(t)
  const input = { ...direct, confirm:true }
  await assert.rejects(run({ ...input, revision:'old' }), /工程已变更/)
  assert.equal(requests.length, 0)
  provider.reply = 'invalid'
  await assert.rejects(run(input), /JSON/)
  provider.reply = directions
  provider.beforeResponse = () => { source.revision = 'r2' }
  await assert.rejects(run(input), /工程已变更/)
  await assert.rejects(run({ ...direct, replies:[directions], apply:true }), /工程已变更/)
  assert.equal(requests.length, 2)
  assert.equal(saved.length, 0)
})

test('an aborted direction request can retry and apply to the original project without a second generation', async t => {
  const { provider, saved, requests, run } = await fixture(t)
  const input = { ...direct, confirm:true, useMemories:true }
  const controller = new AbortController()
  provider.reply = directions
  provider.beforeResponse = () => controller.abort()
  await assert.rejects(run(input, controller.signal))
  assert.equal(saved.length, 0)
  provider.beforeResponse = undefined
  const ready = await run(input)
  assert.equal(saved.length, 0)
  assert.deepEqual(requests[0].messages, requests[1].messages)
  assert.ok(context(requests[1]).memories.length > 0)
  const applied = await run({ ...direct, apply:true, replies:[ready.reply] })
  assert.equal(applied.project.id, direct.id)
  assert.deepEqual(saved, [ready.project])
  assert.equal(requests.length, 2)
})
