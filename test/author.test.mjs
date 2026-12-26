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
const directAll = { id:'draft', revision:'r1', mode:'directAll' }
const actOne = { sceneId:'scene-1', ...directions }
const actTwo = { sceneId:'scene-2', lines:[{ ...cue, id:'line-4', motion:'none' }] }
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

test('whole-film direction carries staged performances across scenes without changing single-scene prompts', () => {
  const source = template(), before = structuredClone(source)
  const run = (...replies) => authorStep(source, { ...directAll, replies })
  const isolated = authorStep(source, direct)
  assert.doesNotMatch(JSON.stringify(isolated), /风停了|后院|sceneId|lastCue/)
  const start = run()
  assert.deepEqual([start.index, start.total, start.sceneId], [1,2,'scene-1'])
  assert.equal(context(start).previous, undefined)
  assert.deepEqual(context(start).next, { title:'后院', lines:[{ speaker:'旁白', text:'风停了。' }] })
  assert.doesNotMatch(JSON.stringify(start), /line-4|voice-a|周末去海边/)
  const next = run(JSON.stringify(actOne))
  assert.deepEqual([next.index, next.total, next.sceneId], [2,2,'scene-2'])
  assert.equal(context(next).sceneId, 'scene-2')
  assert.equal(context(next).next, undefined)
  assert.deepEqual(context(next).previous.lastCue, { ...cue, motion:'lean' })
  assert.equal(context(next).previous.lines.at(-1).speaker, '阿岚')
  assert.doesNotMatch(JSON.stringify(next), /line-3|voice-a/)
  const preview = run(actOne, actTwo).project
  validate(preview)
  assert.deepEqual(preview.scenes[0].lines[0], before.scenes[0].lines[0])
  assert.equal(preview.scenes[0].lines[1].emotion, 'shy')
  assert.equal(preview.scenes[0].lines[2].motion, 'lean')
  assert.equal(preview.scenes[1].lines[0].pause, cue.pause)
  assert.deepEqual(source, before)
})

test('locked scenes provide bounded context and empty scenes consume no steps', () => {
  const source = template()
  const empty = { id:'empty', title:'空场', lines:[] }
  const locked = { id:'locked', title:'过场', lines:Array.from({length:6},(_,i)=>({
    ...source.scenes[0].lines[0], id:'locked-'+i, text:String(i)+'花'.repeat(190)+i,
    motion:'shake', direction:'听见敲门声。', audio:'hidden.wav',
  })) }
  source.scenes.splice(1,0,locked,empty)
  const start = authorStep(source, directAll)
  assert.equal(start.total,2)
  assert.equal(context(start).next.lines.length,3)
  assert.equal(context(start).next.lines[2].text, '2'+'花'.repeat(179)+'…')
  const next = authorStep(source, { ...directAll, replies:[actOne] })
  const { previous } = context(next)
  assert.equal(previous.title,'过场')
  assert.equal(previous.lines.length,3)
  assert.equal(previous.lines[0].text,'…'+'花'.repeat(179)+'3')
  assert.equal(previous.lastCue.motion,'shake')
  assert.doesNotMatch(JSON.stringify(next), /hidden\.wav|locked-5/)
  const {project} = authorStep(source, { ...directAll, replies:[actOne,actTwo] })
  assert.deepEqual(project.scenes.slice(1,3),[locked,empty])
})

test('whole-film direction only accepts complete replies in scene order and counts eligible scenes', () => {
  const source = template(), before = structuredClone(source)
  const run = (...replies) => authorStep(source, { ...directAll, replies })
  assert.throws(()=>run(directions), /场次 ID/)
  assert.throws(()=>run(actTwo), /场次 ID/)
  assert.throws(()=>run(actOne,actOne), /场次 ID/)
  assert.throws(()=>run({ ...actOne, lines:actOne.lines.slice(1) }), /分镜/)
  for (const id of ['line-1','line-3','line-4']) {
    assert.throws(()=>run({ ...actOne, lines:[actOne.lines[0], { ...cue, id }] }), /台词 ID/)
  }
  assert.throws(()=>run(actOne,{ ...actTwo, lines:[{ ...cue, id:'line-4', pause:3 }] }), /停顿/)
  assert.throws(()=>run(actOne,actTwo,actTwo), /数量/)
  assert.deepEqual(source, before)
  source.scenes = Array.from({length:21},(_,i)=>({
    id:'scene-'+i, title:'第 '+i+' 幕', lines:[{ ...before.scenes[1].lines[0], id:'l'+i }],
  }))
  assert.throws(()=>run(), /20/)
  source.scenes[0].lines[0].locked=true
  assert.equal(run().total,20)
  for (const scene of source.scenes) scene.lines[0].locked=true
  assert.throws(()=>run(), /解锁/)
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

test('only complete, current whole-film previews can apply after retrying a failed scene', async t => {
  const { provider, source, saved, requests, run } = await fixture(t)
  const before = structuredClone(source)
  provider.reply = actOne
  const next = await run({ ...directAll, confirm:true })
  const replies = [next.reply]
  assert.equal(next.sceneId,'scene-2')
  await assert.rejects(run({ ...directAll, replies, apply:true }), /完成/)
  provider.reply = actOne
  await assert.rejects(run({ ...directAll, replies, confirm:true }), /场次 ID/)
  assert.equal(saved.length,0)
  assert.deepEqual(before,source)
  provider.reply = actTwo
  const preview = await run({ ...directAll, replies, confirm:true })
  assert.equal(saved.length,0)
  assert.deepEqual(requests.map(r=>context(r).sceneId),['scene-1','scene-2','scene-2'])
  assert.deepEqual(requests[1].messages,requests[2].messages)
  replies.push(preview.reply)
  await assert.rejects(run({ ...directAll, replies, apply:true, revision:'stale' }), /变更/)
  await run({ ...directAll, replies, apply:true })
  assert.equal(requests.length,3)
  assert.deepEqual(saved,[preview.project])
})

test('whole-film direction checks later scene lengths before contacting the provider', async t => {
  const { source, requests, saved, run } = await fixture(t)
  const scene = source.scenes[1]
  scene.lines = Array.from({length:25},(_,i)=>({
    ...scene.lines[0], id:'long-'+i, text:'风'.repeat(2000),
  }))
  validate(source)
  await assert.rejects(run({ ...directAll, confirm:true }), /后院.*过长/)
  assert.equal(requests.length,0)
  assert.equal(saved.length,0)
})

test('selected lines are the only writable IDs, while other performances remain context', () => {
  const source = template(), before = structuredClone(source)
  const input = { ...direct, lineIds:['line-3'] }
  const { outputIds, lines } = context(authorStep(source,input))
  assert.deepEqual(outputIds,['line-3'])
  assert.equal(lines[0].locked,true)
  assert.equal(lines[1].contextOnly,true)
  assert.equal(lines[1].locked,false)
  assert.equal(lines[1].shot,source.scenes[0].lines[1].shot)
  assert.equal(lines[1].motion,source.scenes[0].lines[1].motion)
  assert.ok(!lines[2].contextOnly)
  for (const lineIds of [null,[],'line-3',['line-3','line-3'],['line-1'],['line-4'],['missing']])
    assert.throws(() => authorStep(source,{ ...input,lineIds }),/选句/)
  for (const other of [write,directAll,{ ...direct,mode:'review' }])
    assert.throws(() => authorStep(source,{ ...other,lineIds:['line-3'] }),/单场/)
  const finish = (lines,extra={}) => authorStep(source,{ ...input,replies:[{lines}],...extra })
  for (const id of ['line-1','line-2','line-4']) assert.throws(() => finish([{ ...cue,id }]),/ID/)
  assert.throws(() => finish(directions.lines),/分镜/)
  assert.throws(() => finish([directions.lines[0]],{acceptLineIds:['line-2']}),/接受范围/)
  const result = finish([directions.lines[0]]).project
  assert.deepEqual(result.scenes[0].lines.slice(0,2),source.scenes[0].lines.slice(0,2))
  assert.equal(result.scenes[0].lines[2].motion,'lean')
  assert.deepEqual(result.scenes[1],source.scenes[1])
  assert.deepEqual(source,before)
})

test('partial acceptance validates the entire proposal before saving only the chosen changes', async t => {
  const { source, requests, saved, run } = await fixture(t)
  const input = { ...directAll,replies:[actOne,actTwo],acceptLineIds:['line-4','line-2'] }
  const apply = extra => run({ ...input,apply:true,...extra })
  for (const acceptLineIds of [[],null,'line-2',['line-1'],['line-2','line-2'],['missing']])
    await assert.rejects(apply({acceptLineIds}),/接受范围/)
  await assert.rejects(apply({replies:[actOne]}),/完成全部分镜/)
  await assert.rejects(apply({replies:[{
    ...actOne,lines:[{ ...actOne.lines[0],pause:3 },actOne.lines[1]],
  },actTwo]}),/停顿/)
  await assert.rejects(run({ ...write,acceptLineIds:['line-1'],confirm:true }),/逐句接受/)
  const preview = (await run(input)).project
  assert.equal(saved.length,0)
  assert.deepEqual(preview.scenes[0].lines[0],source.scenes[0].lines[0])
  assert.equal(preview.scenes[0].lines[1].direction,cue.direction)
  assert.deepEqual(preview.scenes[0].lines[2],source.scenes[0].lines[2])
  assert.equal(preview.scenes[1].lines[0].direction,cue.direction)
  await apply()
  assert.deepEqual(saved,[preview])
  assert.equal(requests.length,0)
})

const review = { id:'draft',revision:'r1',mode:'review' }
const note = { lineId:'line-2',issue:'听者表情泄露了答案。',suggestion:'下一句再给反应。' }

test('review uses only the requested scope, redacts media and never edits the project', () => {
  const source = template()
  source.actors[0].sprites = { neutral:'face.png' }
  Object.assign(source.scenes[0].lines[1],{ audio:'voice.wav',audioDuration:2.1 })
  const before = structuredClone(source)
  const full = context(authorStep(source,review))
  assert.equal(full.mode,'review')
  assert.deepEqual(full.scenes.map(s => s.sceneId),['scene-1','scene-2'])
  const input = { ...review,sceneId:'scene-1' }
  const step = authorStep(source,input)
  const { scenes } = context(step)
  assert.equal(scenes.length,1)
  assert.deepEqual(scenes[0].stage.portraits,[{name:'阿岚',expressions:['neutral']}])
  assert.deepEqual(scenes[0].lines[1].visible,['阿岚'])
  assert.equal(scenes[0].lines[0].motion,source.scenes[0].lines[0].motion)
  assert.equal(scenes[0].lines[1].motion,undefined)
  assert.equal(scenes[0].lines[0].reaction,undefined)
  assert.match(step.messages[0].content,/"nod":"点头"/)
  assert.equal(scenes[0].lines[1].seconds,2.1)
  assert.doesNotMatch(JSON.stringify(step), /face\.png|voice\.wav|voice-a|风停了|line-4|花店周三/)
  assert.ok(context(authorStep(source,{...input,useMemories:true})).memories.length)
  const finish = notes => authorStep(source,{ ...input,replies:[{notes}] })
  assert.deepEqual(finish([]),{review:{notes:[]}})
  assert.deepEqual(finish([{...note,text:'不能写入',audio:'private.wav'}]),{review:{notes:[note]}})
  for (const notes of [null,{},[null],[{...note,lineId:'line-4'}],[{...note,issue:' '}],
    [{...note,suggestion:'改'.repeat(201)}],Array(31).fill(note)]) assert.throws(()=>finish(notes))
  assert.throws(()=>authorStep(source,{...input,sceneId:'missing'}),/场次/)
  assert.throws(()=>authorStep(source,{...input,replies:[{notes:[]},{notes:[]}]}),/一条回复/)
  assert.deepEqual(source,before)
})

test('review reconstructs an unsaved draft including partial acceptance and new actors, with independent consent', () => {
  const source = template(), before = structuredClone(source)
  const draft = { ...direct, useMemories:true, replies:[directions],acceptLineIds:['line-3'] }
  const step = authorStep(source,{ ...review,draft })
  const data = context(step)
  assert.equal(data.scenes.length,1)
  assert.equal(data.scenes[0].lines[1].direction,undefined)
  assert.equal(data.scenes[0].lines[2].direction,cue.direction)
  assert.deepEqual(data.memories,[])
  const partial = { mode:'direct', sceneId:'scene-1', lineIds:['line-2'],replies:[{ lines:[directions.lines[1]] }] }
  assert.equal(context(authorStep(source,{ ...review,draft:partial })).scenes[0].lines[1].direction,cue.direction)
  const last = { lines:[second.lines[0],{ ...second.lines[1],speaker:'阿岚的朋友' }] }
  const written = context(authorStep(source,{ ...review,draft:{...write,replies:[outline,first,last]} }))
  assert.equal(written.title,outline.title)
  assert.equal(written.standIn,write.standIn)
  assert.equal(written.scenes[1].lines[1].speaker,'阿岚的朋友')
  assert.ok(written.cast.some(a => a.name==='阿岚的朋友'))
  assert.deepEqual(source,before)
})

test('review validates the draft before any request and refuses writes even for malicious responses', async t => {
  const { source, provider, requests, saved, run } = await fixture(t)
  const draft = { ...directAll,replies:[actOne,actTwo] }
  const input = { ...review,confirm:true,draft }
  for (const extra of [{mode:'review'},{id:'other'},{revision:'old'},{draft:{}},{apply:true},
    {confirm:true},{replies:[actOne]},{acceptLineIds:['line-1']}]) {
    await assert.rejects(run({...input,draft:{...draft,...extra}}))
  }
  await assert.rejects(run({ ...input,sceneId:'scene-2',draft:{...direct,replies:[directions]} }),/范围/)
  await assert.rejects(run({ ...review,replies:[{notes:[]}],apply:true }),/审片/)
  assert.equal(requests.length,0)
  provider.reply = {notes:[{...note,audio:'file.wav'}],project:source,apply:true}
  const result = await run(input)
  assert.deepEqual(result,{review:{notes:[note]},reply:{notes:[note]}})
  assert.equal(context(requests[0]).scenes[1].lines[0].direction,cue.direction)
  provider.beforeResponse = () => { source.revision='r2' }
  await assert.rejects(run(input),/工程已变更/)
  assert.equal(requests.length,2)
  assert.equal(saved.length,0)
})

test('oversized reviews fail before generation and can switch to one scene', async t => {
  const { source, requests, run } = await fixture(t)
  const scene = source.scenes[1]
  scene.lines = Array.from({length:25},(_,i)=>({
    ...scene.lines[0], id:'long-'+i, text:'风'.repeat(2000),
  }))
  await assert.rejects(run({...review,confirm:true}),/过长.*单场审片/)
  assert.equal(requests.length,0)
  const step = await run({...review,sceneId:'scene-1'})
  assert.deepEqual(context(step).scenes.map(s=>s.sceneId),['scene-1'])
})
