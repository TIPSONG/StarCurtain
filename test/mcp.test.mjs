import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { dispatch } from '../mcp.mjs'

const rpc = (method, params, port) => dispatch(JSON.stringify({ jsonrpc: '2.0', id: 0, method, params }), port)
const invoke = async (name, args, port) => (await rpc('tools/call', { name, arguments: args }, port)).result

test('stdio JSON-RPC negotiation and notifications never send unexpected data', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18' })
  assert.equal(init.id, 0)
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.deepEqual((await rpc('ping')).result, {})
  assert.equal(await dispatch('{"jsonrpc":"2.0","method":"notifications/initialized"}'), undefined)
  assert.equal((await dispatch('{')).error.code, -32700)
  assert.equal((await rpc('unknown')).error.code, -32601)
  assert.equal((await rpc('tools/call', { name: 'unknown' })).error.code, -32602)
  const { tools } = (await rpc('tools/list')).result
  assert.equal(tools.length, 12)
  const outputs = tools.find(t => t.name==='studio_outputs')
  assert.deepEqual(outputs.inputSchema.required,['id'])
  assert.equal(outputs.inputSchema.properties.checkVideo.default,false)
  assert.equal(outputs.annotations.readOnlyHint,true)
  assert.deepEqual(tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name),
    ['studio_create', 'studio_save', 'studio_author', 'studio_dub', 'studio_export', 'studio_cancel'])
  assert.deepEqual(tools.filter(t => t.annotations.openWorldHint).map(t => t.name),
    ['studio_voices', 'studio_dub'])
  const dub = tools.find(t => t.name === 'studio_dub')
  assert.deepEqual(dub.inputSchema.required, ['id', 'revision'])
  assert.deepEqual(dub.inputSchema.properties.confirm.type, 'boolean')
  assert.equal(dub.inputSchema.properties.confirm.default, false)
  assert.equal(dub.inputSchema.properties.exportMp4.default, false)
  assert.equal(dub.inputSchema.properties.height.default, 720)
  assert.equal(dub.inputSchema.properties.fps.default, 24)
  assert.equal(tools.find(t => t.name === 'studio_cancel').annotations.destructiveHint, true)
})

test('local adapter creates, reads, audits, saves with revision checks, and tracks export jobs', async t => {
  const template = {
    id: 'old', revision: 'r0', title: '模板', memories:['私人记忆'],
    narratorVoiceId: 'narrator',
    actors: [{ id: 'blue', name: '小蓝', voiceId: 'voice-blue', sprites: { neutral: 'blue.png' }, color: '#123456' }],
    scenes: [{ title: '路口', bg: 'road.png', lines: [] }, { title: '站台', bg: 'train.png', lines: [] }],
  }
  const projects = new Map([[template.id, template]])
  let writes = 0, requests = 0, exported
  const server = createServer(async (req, res) => {
    requests++
    const send = value => res.end(JSON.stringify(value))
    if (req.method === 'GET') {
      if (req.url === '/api/projects') return send([...projects.values()].map(({ id, title }) => ({ id, title })))
      if (req.url === '/api/jobs/j1') return send({ id: 'j1', status: 'done', url: '/exports/test.srt' })
      const p = projects.get(req.url.split('/api/projects/')[1])
      if (p) return send(p)
    } else if (req.method === 'POST') {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) body += chunk
      const data = JSON.parse(body)
      if (req.url === '/api/projects') {
        const saved = { ...data, revision: 'r' + ++writes }
        projects.set(data.id, saved)
        return send(saved)
      }
      if (req.url === '/api/export') {
        exported = data
        return send({ id: 'j1', status: 'running' })
      }
    }
    res.statusCode = 404
    send({ error: '未找到' })
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()
  async function call(name, args) {
    const result = await invoke('studio_' + name, args, port)
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  for (const [tool, args] of [
    ['studio_read', { id: '../jobs' }],
    ['studio_save', { project: { ...template, revision: undefined } }],
    ['studio_export', { id: 'old', format: 'srt', fps: 48 }],
    ['studio_create', { title: '空', script: '  ' }],
  ]) assert.equal((await invoke(tool, args, port)).isError, true)
  assert.equal(requests, 0)
  assert.deepEqual(await call('list'), [{ id: 'old', title: '模板' }])
  const created = await call('create', { title: '末班车', script: '# 站台\n小蓝（开心）：赶上了！\n小白：真的？', templateId: 'old' })
  assert.notEqual(created.id, template.id)
  assert.equal(created.scenes[0].bg, 'train.png')
  assert.deepEqual(created.actors[0], template.actors[0])
  assert.equal(created.narratorVoiceId, template.narratorVoiceId)
  assert.equal(created.memories,undefined)
  assert.equal(created.scenes[0].lines[0].emotion, 'happy')
  assert.equal(created.actors.length, 2)
  const { id } = created
  assert.deepEqual(await call('read', { id }), created)
  assert.deepEqual((await call('audit', { id })).issues, [])
  const changed = await call('save', { project: {
    ...created, title: '末班车 2', narratorVoiceId: '',
    actors: created.actors.map(a => ({ ...a, voiceId: 'voice-' + a.id })),
  } })
  assert.equal(changed.narratorVoiceId, '')
  assert.equal(changed.memories,undefined)
  assert.deepEqual(projects.get(id).memories,template.memories)
  assert.equal(changed.actors[1].voiceId, 'voice-' + created.actors[1].id)
  assert.notEqual(changed.revision, created.revision)
  assert.equal((await invoke('studio_save', { project: created }, port)).isError, true)
  assert.equal(writes, 2)
  const job = await call('export', { id, format: 'srt' })
  assert.deepEqual(exported, { project: projects.get(id), format: 'srt', height: 720, fps: 24 })
  const status = await call('status', { id: job.id })
  assert.equal(status.url, 'http://127.0.0.1:' + port + '/exports/test.srt')
  assert.equal((await invoke('studio_read', { id: 'missing' }, port)).content[0].text, '未找到')
})

test('dubbing forwards the exact scene and revision, defaults to preview and rejects implicit confirmation', async t => {
  const requests = []
  const server = createServer(async (req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : undefined
    requests.push([req.method, req.url, body])
    const send = value => res.end(JSON.stringify(value))
    if (req.url === '/api/voices') return send([{ id: 'v', name: '小蓝' }])
    if (req.url === '/api/dub') {
      if (body.revision !== 'r1') {
        res.statusCode = 400
        return send({ error: '工程已变更' })
      }
      if (!body.confirm) return send({
        preview: true, total: 1, skipped: { recorded: 1, unassigned: 2, invalid: 0 },
        lines: [{ lineId: 'l1', speaker: 'blue', profile_id: 'v' }],
      })
      return send({ id: 'dub-1', projectId: body.id, status: 'running' })
    }
    if (req.url === '/api/cancel') return send({ ok: true })
    if (req.url === '/api/jobs/dub-1') return send({ status: 'cancelled', completed: 0, errors: [] })
    if (req.url === '/api/jobs/movie') return send({ status:'done', phase:'rendering', url:'/exports/scene-movie.mp4' })
    res.statusCode = 404
    send({ error: 'unexpected request' })
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()
  const call = async (name, args) => {
    const result = await invoke('studio_' + name, args, port)
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const project = { id: 'p1', revision: 'r1' }
  const scene = { ...project, sceneId: 'scene-2' }
  const movie = { ...project, exportMp4:true, height:1080, fps:30 }
  for (const args of [
    { id: 'p1' }, { ...project, revision: ' ' }, { ...scene, sceneId: '' },
    { ...project, confirm: 'true' }, { ...project, confirm: 1 }, { ...project, confirm: null },
    { ...scene, confirm: true, overwrite: true },
    { ...scene, exportMp4:true }, { ...movie, exportMp4:'true' },
    { ...movie, height:360 }, { ...movie, fps:60 },
  ]) assert.equal((await invoke('studio_dub', args, port)).isError, true)
  assert.equal((await invoke('studio_cancel', { id: '../jobs' }, port)).isError, true)
  assert.equal(requests.length, 0)
  assert.deepEqual(await call('voices'), [{ id: 'v', name: '小蓝' }])
  const preview = await call('dub', project)
  assert.equal(preview.preview, true)
  assert.equal(preview.lines[0].profile_id, 'v')
  assert.equal((await call('dub', { ...scene, confirm: false })).preview, true)
  const stale = await invoke('studio_dub', { ...scene, revision: 'r0', confirm: true }, port)
  assert.equal(stale.isError, true)
  assert.equal(stale.content[0].text, '工程已变更')
  const job = await call('dub', { ...scene, confirm: true })
  assert.equal(job.status, 'running')
  assert.equal((await call('cancel', { id: job.id })).ok, true)
  assert.equal((await call('status', { id: job.id })).status, 'cancelled')
  assert.equal((await call('dub',movie)).preview,true)
  await call('dub',{ ...movie, confirm:true })
  assert.equal((await call('status',{id:'movie'})).url,'http://127.0.0.1:' + port + '/exports/scene-movie.mp4')
  assert.deepEqual(requests, [
    ['GET', '/api/voices', undefined],
    ['POST', '/api/dub', { ...project, confirm: false }],
    ['POST', '/api/dub', { ...scene, confirm: false }],
    ['POST', '/api/dub', { ...scene, revision: 'r0', confirm: true }],
    ['POST', '/api/dub', { ...scene, confirm: true }],
    ['POST', '/api/cancel', { id: 'dub-1' }],
    ['GET', '/api/jobs/dub-1', undefined],
    ['POST', '/api/dub', { ...movie, confirm:false }],
    ['POST', '/api/dub', { ...movie, confirm:true }],
    ['GET', '/api/jobs/movie', undefined],
  ])
})
