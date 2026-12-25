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

function setup(handler) {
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
    }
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
