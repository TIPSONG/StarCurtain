import test from 'node:test'
import assert from 'node:assert/strict'
import { dub } from '../dubbing.mjs'
import { parseScript, timeline } from '../public/director.mjs'
import { assignVoices, bindRecording, voicePlan } from '../public/dubbing.mjs'

function fixture() {
  const script = '# 黄昏\n旁白：风停了。\n你：下车吗？\n小满（开心）：好呀！\n# 车站\n小满：到了。\n你：……'
  const parsed = parseScript(script)
  const cast = new Map([['', 'narrator'], [parsed.actors[1].id, 'cast']])
  return { ...assignVoices(parsed, cast), id: 'play', revision: 'r0' }
}

function setup(handler, overrides={}) {
  let project = fixture()
  const controller = new AbortController()
  const calls = []
  const services = {
    readProject: () => structuredClone(project),
    saveProject(p) {
      assert.equal(p.revision, project.revision, 'stale project')
      project = { ...structuredClone(p), revision: p.revision + 'x' }
      return services.readProject()
    },
    async voices(input, signal) {
      calls.push(input)
      if (!input) return [{id:'cast'}, {id:'narrator'}]
      if (handler) await handler(input, signal)
      return { name: input.profile_id + '.wav', audioDuration: 2.007 }
    },
    async runJob(kind, details, run) {
      assert.equal(kind, 'dub')
      await run(details, controller.signal)
      return details
    },
    ...overrides
  }
  return {
    ...services, calls, controller,
    run(extra = {}) { return dub({id: project.id, revision:project.revision, ...extra},services) }
  }
}

test('planning never contacts AnimaVN, skips recordings, invalid speech and unassigned actors', () => {
  const f = setup()
  const p = f.readProject()
  p.scenes[0].lines[0].audio = 'manual.wav'
  p.scenes[1].lines[0].text = '海'.repeat(501)
  f.saveProject(p)
  const plan = f.run()
  assert.deepEqual(plan.skipped, {recorded:1, invalid:2, unassigned:1})
  assert.deepEqual(plan.lines, [{lineId:'line-3',speaker:p.actors[1].id,profile_id:'cast'}])
  assert.deepEqual(f.run({confirm:'true'}), plan)
  assert.throws(() => f.run({confirm:true,revision:'r0'}), /重新读取/)
  assert.throws(() => f.run({sceneId:'missing'}), /场次/)
  assert.throws(() => f.run({confirm:true,sceneId:'scene-2'}), /没有待配音/)
  assert.deepEqual(f.calls, [])
})

test('scene job forwards the intended emotion, checkpoints timing and retains longer locked shots', async () => {
  const f = setup()
  const p = f.readProject()
  Object.assign(p.scenes[0].lines[2], {locked:true, duration:7})
  f.saveProject(p)
  const job = await f.run({confirm:true,sceneId:'scene-1'})
  assert.equal(job.completed, 2)
  assert.equal(job.progress, 1)
  assert.equal(job.revision, f.readProject().revision)
  assert.deepEqual(f.calls[2], {profile_id:'cast',emotion:'开心',text:'好呀！'})
  const [a, b, c, d] = timeline(f.readProject()).entries.map(e => e.line)
  assert.equal(a.audioDuration, 2.007)
  assert.equal(a.duration, 2.357)
  assert.equal(b.audio, '')
  assert.equal(c.duration, 7)
  assert.equal(d.audio, '')
  assert.equal(f.run().total, 1)
  bindRecording(c, {name:'longer.wav',audioDuration:8})
  assert.equal(c.duration, 8.35)
  assert.equal(c.locked, true)
})

test('cancel and service errors keep completed recordings, retry does not charge for them again', async () => {
  for (const reason of ['cancel','error']) {
    let fail = true
    const f = setup(input => {
      if (input.profile_id !== 'cast' || !fail) return
      if (reason === 'cancel') f.controller.abort()
      else throw new Error('offline')
    })
    await assert.rejects(f.run({confirm:true}), reason === 'cancel' ? {name:'AbortError'} : /offline/)
    assert.equal(f.readProject().scenes[0].lines[0].audio, 'narrator.wav')
    assert.equal(f.run().total,2)
    if (reason === 'error') {
      fail = false
      await f.run({confirm:true})
      assert.equal(f.run().total,0)
      assert.equal(f.calls.filter(c => c?.profile_id === 'narrator').length, 1)
    }
  }
})

test('missing voices and edits during synthesis cannot replace saved work', async () => {
  const unavailable = setup()
  const changed = unavailable.readProject()
  changed.actors[1].voiceId = 'deleted'
  unavailable.saveProject(changed)
  await assert.rejects(unavailable.run({confirm:true}), /音色已不可用/)
  assert.deepEqual(unavailable.calls,[undefined])
  const f = setup(() => {
    const p = f.readProject()
    p.scenes[0].lines[0].text = '新的台词'
    f.saveProject(p)
  })
  await assert.rejects(f.run({confirm:true}), /stale project/)
  const first = f.readProject().scenes[0].lines[0]
  assert.equal(first.text,'新的台词')
  assert.equal(first.audio,'')
})

test('explicit preflight keeps unsaved choices local, groups repeated speech and never synthesizes', async () => {
  const checks = []
  const f = setup(null, {
    async explainVoice(input) {
      checks.push(input)
      if (input.profile_id==='narrator') return {status:'cached',emotion:'平静',fallback:false}
      return {status:'generate',emotion:'常态',fallback:true,request:'private'}
    }
  })
  const source = f.readProject()
  source.scenes[1].lines[0].text = source.scenes[0].lines[2].text
  source.scenes[1].lines[0].emotion = source.scenes[0].lines[2].emotion
  const stored = f.saveProject(source)
  const input = {preflight:true,assignments:{[source.actors[0].id]:'invalid'}}
  assert.throws(()=>f.run({...input,confirm:true}),/分开/)
  assert.throws(()=>f.run({...input,preflight:false}),/临时音色/)
  assert.throws(()=>f.run({...input,assignments:{unknown:'v'}}),/分配/)
  assert.throws(()=>f.run({...input,preflight:'true'}),/预检/)
  assert.deepEqual(f.calls,[])
  const report = await f.run(input)
  assert.deepEqual(f.calls,[undefined])
  assert.equal(checks.length,2)
  assert.deepEqual(report.preflight,{cached:1,generate:1,repeat:1,fallback:2,unavailable:1,unknown:0,reusable:0})
  assert.deepEqual(report.lines.map(l=>l.status),['cached','unavailable','generate','repeat'])
  assert.doesNotMatch(JSON.stringify(report),/private|好呀/)
  assert.deepEqual(f.readProject(),stored)
  assert.equal((await f.run({...input,sceneId:'scene-2'})).total,1)
})

test('preflight does not invent cache results or return stale plans after interruption', async () => {
  const offline = setup(null,{async voices(){throw Error('offline')}})
  assert.equal((await offline.run({preflight:true})).preflight.unknown,3)
  const stopped = new AbortController()
  const interrupted = setup(null,{signal:stopped.signal,async explainVoice(){stopped.abort()}})
  await assert.rejects(interrupted.run({preflight:true}),{name:'AbortError'})
  const edited = setup(null,{async explainVoice(){
    edited.saveProject(edited.readProject())
    return {status:'cached'}
  }})
  await assert.rejects(edited.run({preflight:true}),/预检期间/)
})

test('a successful synthesis lost to a revision conflict is reused only for the same unrecorded line', async () => {
  for (const variant of ['title','text','speaker','emotion','voice','manual','missing']) {
    let moved = false
    const f = setup(() => {
      if (moved) return
      moved = true
      const project = f.readProject()
      const line = project.scenes[0].lines[0]
      project.title = '新标题'
      if (variant==='text') line.text = '还在下雨。'
      if (variant==='emotion') line.emotion = 'happy'
      if (variant==='voice') project.narratorVoiceId = 'cast'
      if (variant==='speaker') {
        line.speaker = project.actors[1].id
        project.actors[1].voiceId = 'narrator'
      }
      if (variant==='manual') line.audio = 'manual.wav'
      f.saveProject(project)
    },{hasRecording:()=>variant!=='missing',async explainVoice(){return {status:'generate'}}})
    await assert.rejects(f.run({confirm:true}),/stale project/)
    assert.equal(f.readProject().title,'新标题')
    const report = await f.run({preflight:true})
    assert.equal(report.preflight.reusable,variant==='title'?1:0,variant)
    const job = await f.run({confirm:true})
    assert.equal(job.reused,variant==='title'?1:0,variant)
    assert.equal(f.calls.filter(Boolean).length,['title','manual'].includes(variant)?3:4,variant)
    assert.equal(f.readProject().title,'新标题')
    if (variant==='manual') assert.equal(f.readProject().scenes[0].lines[0].audio,'manual.wav')
    const done = await f.run({preflight:true})
    assert.equal(done.total,0)
    assert.equal(done.preflight.generate,0)
  }
})

test('temporary recordings expire after 30 minutes and only the newest 32 survive', async t => {
  let now = Date.now()
  t.mock.method(Date,'now',() => now)
  let n = 0
  const f = setup(() => {
    const p = f.readProject()
    p.scenes[0].lines[0].text = '台词 ' + ++n
    f.saveProject(p)
  },{hasRecording:()=>true,async explainVoice(){return {status:'generate'}}})
  const original = f.readProject().scenes[0].lines[0].text
  for (let i=0; i<33; i++) await assert.rejects(f.run({confirm:true}), /stale project/)
  async function reuse(text) {
    const p = f.readProject()
    p.scenes[0].lines[0].text = text
    f.saveProject(p)
    return (await f.run({preflight:true})).preflight.reusable
  }
  assert.equal(await reuse(original),0)
  assert.equal(await reuse('台词 1'),1)
  now += 30*60*1000
  assert.equal(await reuse('台词 1'),0)
})

test('a recovered clip deleted during a job is never bound or silently synthesized again', async () => {
  let checks = 0
  const f = setup(() => f.saveProject(f.readProject()),{hasRecording:()=>++checks===1})
  await assert.rejects(f.run({confirm:true}), /stale project/)
  await assert.rejects(f.run({confirm:true}), /临时录音已失效/)
  assert.equal(f.readProject().scenes[0].lines[0].audio,'')
  assert.equal(f.calls.filter(Boolean).length,1)
})
