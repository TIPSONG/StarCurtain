import test from 'node:test'
import assert from 'node:assert/strict'
import { dub } from '../dubbing.mjs'
import { parseScript, audit } from '../public/director.mjs'

function fixture() {
  const script = parseScript('# 楼下\n你：钥匙在你那儿吗？\n星星：在呢。\n# 门口\n星星：开了。')
  script.actors[1].voiceId = 'actor'
  script.scenes[1].lines[0].pause = .75
  let project = { ...script, id:'story', revision:'v1' }
  const controller = new AbortController()
  const calls = [], renders = []
  const services = {
    readProject: () => structuredClone(project),
    saveProject(next) {
      assert.equal(next.revision, project.revision)
      project = { ...structuredClone(next), revision:project.revision + 'x' }
      return services.readProject()
    },
    async runJob(kind, details, run) {
      assert.equal(kind,'dub')
      const job = { ...details, progress:0 }
      await run(job,controller.signal)
      return job
    },
    async voices(input) {
      calls.push(input)
      if (!input) return [{id:'actor'}]
      return { name:'clip-' + calls.length + '.wav', audioDuration:2 }
    },
    prepareExport(options) {
      const error = audit(options.project).find(i=>i.level==='error')
      if (error) throw new Error(error.message)
      return async (job, signal) => {
        assert.equal(job.phase,'rendering')
        assert.equal(job.activeLineId,undefined)
        assert.equal(job.progress,job.total ? .5 : 0)
        assert.equal(signal,controller.signal)
        renders.push(options)
        job.url = '/exports/movie.mp4'
      }
    },
  }
  const run = extra => dub({ id:project.id, revision:project.revision, exportMp4:true, ...extra },services)
  return { run, services, calls, renders, controller }
}

test('movie plans check scope, revision and export errors before any synthesis', () => {
  const { run, services, calls, renders } = fixture()
  const plan = run({confirm:'true'})
  assert.equal(plan.preview,true)
  assert.deepEqual([plan.total,plan.exportMp4,plan.height,plan.fps],[2,true,720,24])
  assert.throws(()=>run({sceneId:'scene-1'}),/整个工程/)
  assert.throws(()=>run({exportMp4:'yes'}),/选项/)
  assert.throws(()=>run({confirm:true,revision:'stale'}),/重新读取/)
  const invalid = services.readProject()
  invalid.scenes[0].lines[0].text = ''
  services.saveProject(invalid)
  assert.throws(()=>run({confirm:true}),/台词为空/)
  assert.deepEqual(calls,[])
  assert.deepEqual(renders,[])
})

test('one job renders the latest timed checkpoint, including a silent unassigned line', async () => {
  const { run, services, calls, renders } = fixture()
  const job = await run({ confirm:true, height:1080, fps:30 })
  assert.equal(job.completed,2)
  assert.equal(job.skipped.unassigned,1)
  assert.equal(job.exportMp4,true)
  assert.equal(job.url,'/exports/movie.mp4')
  assert.equal(job.revision,services.readProject().revision)
  assert.deepEqual(renders,[{project:services.readProject(),format:'mp4',height:1080,fps:30}])
  assert.equal(renders[0].project.scenes[1].lines[0].duration,2.75)
  assert.equal(calls.length,3)
})

test('cancel, synthesis error or concurrent edit cannot launch rendering', async () => {
  for (const reason of ['cancel','voice','edit']) {
    const { run, services, controller, renders } = fixture()
    const save = services.saveProject
    if (reason === 'voice') services.voices = async input => {
      if (!input) return [{ id:'actor' }]
      throw new Error('voice failed')
    }
    services.saveProject = next => {
      const saved = save(next)
      if (saved.scenes[1].lines[0].audio) {
        if (reason === 'cancel') controller.abort()
        if (reason === 'edit') save({ ...saved, title:'其他编辑器的改动' })
      }
      return saved
    }
    await assert.rejects(run({confirm:true}),reason === 'cancel' ? {name:'AbortError'} : /voice failed|已停止导出/)
    assert.equal(renders.length,0)
    if (reason === 'edit') assert.equal(services.readProject().title,'其他编辑器的改动')
  }
})

test('a failed render can resume without a second voice query or synthesis', async () => {
  const { run, services, calls, renders } = fixture()
  const prepare = services.prepareExport
  services.prepareExport = () => async () => { throw new Error('renderer offline') }
  await assert.rejects(run({confirm:true}),/renderer offline/)
  const saved = services.readProject()
  assert.equal(run({}).total,0)
  assert.equal(calls.length,3)
  services.prepareExport = prepare
  const job = await run({confirm:true})
  assert.deepEqual([job.phase,job.total,job.completed],['rendering',0,0])
  assert.equal(calls.length,3)
  assert.equal(renders.length,1)
  assert.deepEqual(renders[0].project,saved)
  assert.deepEqual(services.readProject(),saved)
})
