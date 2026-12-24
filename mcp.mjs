import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { parseScript, audit, timeline } from './public/director.mjs'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const id = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,126}$' }
const text = { type: 'string', minLength: 1 }
function tool(name, description, properties, required = Object.keys(properties), readOnlyHint = true) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: name === 'studio_save', openWorldHint: false },
  }
}
const tools = [
  tool('studio_list', '列出保存在本机 StarCurtain 的工程摘要。', {}),
  tool('studio_read', '按工程 id 读取完整工程和 revision。', { id }),
  tool('studio_create', '用中文剧本创建新工程，按行解析并自动分镜。可从 templateId 复用角色和布景。',
    { title: text, script: { ...text, description: '每场以 # 场名 开头，逐行写 角色（情绪）：台词 或 旁白：内容。' }, templateId: id },
    ['title', 'script'], false),
  tool('studio_save', '保存修改后的完整工程，须保留 studio_read 返回的 id 和 revision。',
    { project: { type: 'object', required: ['id', 'revision', 'title', 'actors', 'scenes'] } }, ['project'], false),
  tool('studio_audit', '按工程 id 统计台词、总秒数并检查台词、角色和时长问题。', { id }),
  tool('studio_export', '按工程 id 导出已保存版本。返回任务 id，供 studio_status 查询。',
    { id, format: { type: 'string', enum: ['mp4', 'zip', 'srt'] },
      height: { type: 'integer', enum: [720, 1080], default: 720 },
      fps: { type: 'integer', enum: [24, 30], default: 24 } }, ['id', 'format'], false),
  tool('studio_status', '用导出任务 id 检查进度、错误或下载地址。', { id }),
]

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function checkArgs(schema, args) {
  if (!object(args) || schema.required.some(key => !Object.hasOwn(args, key))) throw new Error('缺少必要参数')
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error('未知参数 ' + key)
    const prop = schema.properties[key]
    let valid
    if (prop.enum) valid = prop.enum.includes(value)
    else if (prop.type === 'object') valid = object(value) && prop.required.every(k => Object.hasOwn(value, k))
    else valid = typeof value === 'string' && value.trim() && (!prop.pattern || new RegExp(prop.pattern).test(value))
    if (!valid) throw new Error('请检查参数 ' + key)
  }
}

async function call(name, args, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('STUDIO_PORT 无效')
  const origin = 'http://127.0.0.1:' + port
  async function api(path, payload) {
    let response
    try {
      response = await fetch(origin + '/api/' + path, {
        redirect: 'error', signal: AbortSignal.timeout(15000),
        ...(payload && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      })
    } catch {
      throw new Error('请求未完成，请确认 StarCurtain 已启动并检查 ' + origin + '。重试写入前请核对工程状态。')
    }
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status)
    return data
  }
  const read = key => api('projects/' + key)
  switch (name) {
    case 'studio_list': return api('projects')
    case 'studio_read': return read(args.id)
    case 'studio_create': {
      const template = args.templateId ? await read(args.templateId) : undefined
      const project = parseScript(args.script, template?.actors)
      if (template) {
        project.scenes.forEach((scene, i) => {
          const source = template.scenes.find(s => s.title === scene.title) || template.scenes[i]
          scene.bg = source?.bg || ''
          if(source?.backdrop) scene.backdrop = source.backdrop
        })
      }
      return api('projects', { id: randomUUID(), title: args.title.trim(), ...project })
    }
    case 'studio_save': {
      const { project } = args
      if (typeof project.id !== 'string' || !new RegExp(id.pattern).test(project.id)
          || typeof project.revision !== 'string' || !project.revision.trim()) {
        throw new Error('保存需要原工程 id 和 revision')
      }
      const current = await read(project.id)
      if (current.revision !== project.revision) throw new Error('工程已变更，请重新读取并合并修改')
      // The service checks revision again at write time, including edits made during this request.
      return api('projects', project)
    }
    case 'studio_audit': {
      const project = await read(args.id)
      const { duration, entries } = timeline(project)
      return { lines: entries.length, duration, issues: audit(project) }
    }
    case 'studio_export': {
      const { format, height = 720, fps = 24 } = args
      return api('export', { project: await read(args.id), format, height, fps })
    }
    case 'studio_status': {
      const job = await api('jobs/' + args.id)
      if (job.url?.startsWith('/exports/')) job.url = origin + job.url
      return job
    }
  }
}

export async function dispatch(line, port = Number(process.env.STUDIO_PORT || 3326)) {
  let request
  const error = (code, message) => ({ jsonrpc: '2.0', id: request?.id ?? null, error: { code, message } })
  const ok = result => ({ jsonrpc: '2.0', id: request.id, result })
  try { request = JSON.parse(line) } catch { return error(-32700, 'Parse error') }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return error(-32600, 'Invalid request')
  if (!Object.hasOwn(request, 'id')) return // Notifications never invoke a tool.
  if (typeof request.id !== 'string' && !Number.isInteger(request.id)) return error(-32600, 'Invalid id')
  const { method, params } = request
  if (method === 'initialize') return ok({
    protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
    capabilities: { tools: {} }, serverInfo: { name: 'starcurtain', version: '1.0.0' },
  })
  if (method === 'ping') return ok({})
  if (method === 'tools/list') return ok({ tools })
  if (method !== 'tools/call') return error(-32601, 'Method not found')
  const spec = tools.find(t => t.name === params?.name)
  if (!spec) return error(-32602, 'Unknown tool')
  const args = params.arguments === undefined ? {} : params.arguments
  try {
    checkArgs(spec.inputSchema, args)
    const data = await call(spec.name, args, port)
    return ok({ content: [{ type: 'text', text: JSON.stringify(data) }] })
  } catch (e) {
    return ok({ isError: true, content: [{ type: 'text', text: e.message }] })
  }
}

if (import.meta.main) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    const reply = await dispatch(line)
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n')
  }
}
