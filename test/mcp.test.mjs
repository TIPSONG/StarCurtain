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
  assert.equal(tools.length, 7)
  assert.deepEqual(tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name),
    ['studio_create', 'studio_save', 'studio_export'])
})

test('local adapter creates, reads, audits, saves with revision checks, and tracks export jobs', async t => {
  const template = {
    id: 'old', revision: 'r0', title: '模板',
    actors: [{ id: 'blue', name: '小蓝', sprites: { neutral: 'blue.png' }, color: '#123456' }],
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
  assert.equal(created.scenes[0].lines[0].emotion, 'happy')
  assert.equal(created.actors.length, 2)
  const { id } = created
  assert.deepEqual(await call('read', { id }), created)
  assert.deepEqual((await call('audit', { id })).issues, [])
  const changed = await call('save', { project: { ...created, title: '末班车 2' } })
  assert.notEqual(changed.revision, created.revision)
  assert.equal((await invoke('studio_save', { project: created }, port)).isError, true)
  assert.equal(writes, 2)
  const job = await call('export', { id, format: 'srt' })
  assert.deepEqual(exported, { project: changed, format: 'srt', height: 720, fps: 24 })
  const status = await call('status', { id: job.id })
  assert.equal(status.url, 'http://127.0.0.1:' + port + '/exports/test.srt')
  assert.equal((await invoke('studio_read', { id: 'missing' }, port)).content[0].text, '未找到')
})
