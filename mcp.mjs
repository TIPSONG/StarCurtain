import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { parseScript, audit, timeline } from './public/director.mjs'

export const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
export function resolvePort() {
  if (process.env.STUDIO_PORT) return Number(process.env.STUDIO_PORT)
  try {
    const { STUDIO_PORT } = parseEnv(readFileSync(new URL('./.env',import.meta.url),'utf8'))
    return Number(STUDIO_PORT || 3326)
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('无法读取星幕端口配置')
    return 3326
  }
}
const id = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,126}$' }
const text = { type: 'string', minLength: 1 }
const lineIds = { type:'array', items:id, minItems:1, maxItems:5000, uniqueItems:true }
function tool(name, description, properties, {
  required = Object.keys(properties), readOnlyHint = true, destructiveHint = false, openWorldHint = false,
} = {}) {
  return {
    name, description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint, openWorldHint },
  }
}
const tools = [
  tool('studio_list', '列出保存在本机 StarCurtain 的工程摘要。', {}),
  tool('studio_read', '按工程 id 读取工程和 revision，不返回私人记忆库。', { id }),
  tool('studio_create', '用中文剧本创建新工程，按行解析并自动分镜。可从 templateId 复用角色、布景及音色设置，不会合成语音。',
    { title: text, script: { ...text, description: '每场以 # 场名 开头，逐行写 角色（情绪）：台词 或 旁白：内容。' }, templateId: id },
    { required: ['title', 'script'], readOnlyHint: false }),
  tool('studio_save', '保存完整工程，保留 studio_read 返回的 id 和 revision。改词或更换说话人会解除本句未替换的旧录音。可设置角色 voiceId 和工程 narratorVoiceId，空串表示跳过该音色。',
    { project: { type: 'object', required: ['id', 'revision', 'title', 'actors', 'scenes'] } },
    { readOnlyHint: false, destructiveHint: true }),
  tool('studio_audit', '检查台词、角色和时长。performance=true 另附本地分镜检查 notes，含连续动作、听者可见性和表情缺图。',
    { id, performance:{ type:'boolean',default:false } }, {required:['id']}),
  tool('studio_author', '由当前助手编剧 write、单场或选句导演 direct、全片逐场导演 directAll、只读审片 review。按 messages 生成 JSON 对象追加至 replies 再调用。收到 project 后先预览，传 apply=true 才新建或更新。审片返回 review，不可应用。不会调用外部模型。',
    { id, revision:text, mode:{ type:'string', enum:['write','direct','directAll','review'] }, sceneId:id, idea:text, standIn:text,
      lineIds:{...lineIds,description:'direct 只排同场指定的未锁定行。'},
      acceptLineIds:{...lineIds,description:'导演完成后只采纳指定分镜，保留其他行原状。'},
      draft:{type:'object', required:['mode','replies'], description:'review 可附带完整创作参数与已完成的 replies，审阅未应用的分镜。去掉 apply 和 confirm。'},
      count:{ type:'integer', enum:[1,2,3,4] }, useMemories:{ type:'boolean', default:false },
      replies:{ type:'array', items:{ type:'object' }, maxItems:20 }, apply:{ type:'boolean', default:false } },
    { required:['id','revision','mode'], readOnlyHint:false, destructiveHint:true }),
  tool('studio_voices', '读取本机 AnimaVN 的音色 id 和名称，不会合成语音。', {}, { openWorldHint: true }),
  tool('studio_dub', '为工程或单场补齐缺失配音。默认仅预览计划。整片可选 exportMp4 配音后直接导出。合成可能外发台词并计费，仅在用户明确授权后传 confirm=true。用同一任务 id 查询 studio_status 获取阶段和下载地址。',
    { id, revision: { ...text, description: 'studio_read 或 studio_save 返回的最新工程 revision' },
      sceneId: { ...id, description: '仅限此场次。省略时包含整个工程。' },
      preflight: { type:'boolean', default:false, description:'通过本机 AnimaVN 预检待配语句的缓存和情绪匹配，不生成配音。不可与 confirm=true 同用。' },
      exportMp4: { type:'boolean', default:false, description:'仅整片。无待配音台词时直接生成视频，无音色的台词保留静音。' },
      height: { type:'integer', enum:[720,1080], default:720 },
      fps: { type:'integer', enum:[24,30], default:24 },
      confirm: { type: 'boolean', default: false, description: '仅在用户明确授权后设为 true，实际合成并保存。' } },
    { required: ['id', 'revision'], readOnlyHint: false, destructiveHint: true, openWorldHint: true }),
  tool('studio_export', '按工程 id 导出已保存版本。返回任务 id，供 studio_status 查询。',
    { id, format: { type: 'string', enum: ['mp4', 'zip', 'srt'] },
      height: { type: 'integer', enum: [720, 1080], default: 720 },
      fps: { type: 'integer', enum: [24, 30], default: 24 } },
    { required: ['id', 'format'], readOnlyHint: false }),
  tool('studio_outputs', '按工程 id 列出最近 5 份可下载成品，附导出时的 revision 和字节数 size，服务重启后仍可查询。checkVideo=true 额外用空画布试编码一帧，检查本机 MP4 环境，不使用工程素材、不配音。',
    { id, checkVideo: { type:'boolean', default:false } }, { required:['id'] }),
  tool('studio_status', '用配音或导出任务 id 检查进度、错误或下载地址。传 current 查询正在执行的任务，空闲返回 null。', { id }),
  tool('studio_cancel', '用任务 id 请求取消正在进行的配音或导出。用 studio_status 核对最终结果。',
    { id: { ...id, description: 'studio_dub 或 studio_export 返回的任务 id' } },
    { readOnlyHint: false, destructiveHint: true }),
]

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function checkArgs(schema, args) {
  if (!object(args) || schema.required.some(key => !Object.hasOwn(args, key))) throw new Error('缺少必要参数')
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error('未知参数 ' + key)
    const prop = schema.properties[key]
    let valid
    if (prop.enum) valid = prop.enum.includes(value)
    else if (prop.type === 'boolean') valid = typeof value === 'boolean'
    else if (prop.type === 'object') valid = object(value) && prop.required.every(k => Object.hasOwn(value, k))
    else if (prop.type === 'array') valid = Array.isArray(value) && value.length <= prop.maxItems &&
      value.length >= (prop.minItems||0) && (!prop.uniqueItems || new Set(value).size===value.length) &&
      value.every(prop.items.type==='object' ? object : item=>typeof item==='string' && new RegExp(prop.items.pattern).test(item))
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
        redirect: 'error', signal: AbortSignal.timeout(path==='export/check'||(path==='dub'&&payload?.preflight) ? 30000 : 15000),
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
  const downloadable = job => job?.url?.startsWith('/exports/') ? { ...job, url:origin+job.url } : job
  // The memory library is managed in the editor. Only explicitly retrieved
  // excerpts may cross the MCP boundary, including during preview and save.
  const visible = ({ memories, ...project }) => project
  switch (name) {
    case 'studio_list': return api('projects')
    case 'studio_read': return visible(await read(args.id))
    case 'studio_create': {
      const template = args.templateId ? await read(args.templateId) : undefined
      const project = parseScript(args.script, template?.actors)
      if (template) {
        if (template.memories) project.memories = template.memories
        project.narratorVoiceId = template.narratorVoiceId || ''
        project.scenes.forEach((scene, i) => {
          const source = template.scenes.find(s => s.title === scene.title) || template.scenes[i]
          scene.bg = source?.bg || ''
          if(source?.backdrop) scene.backdrop = source.backdrop
        })
      }
      return visible(await api('projects', { id: randomUUID(), title: args.title.trim(), ...project }))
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
      return visible(await api('projects', { ...project, memories:current.memories }))
    }
    case 'studio_audit': {
      const project = await read(args.id)
      const { duration, entries } = timeline(project)
      const summary = { lines: entries.length, duration, issues: audit(project) }
      if (args.performance) {
        const {screen} = await import('./public/screening.mjs')
        summary.notes = screen(project).notes
      }
      return summary
    }
    case 'studio_author': {
      const result = await api('author',args)
      if (!result.project) return result
      const { id, revision, title, actors, scenes } = result.project
      const selected = args.mode === 'direct' ? scenes.filter(s=>s.id===args.sceneId) : scenes
      return { applied:!!args.apply, project:{
        id:args.apply ? id : undefined, revision:args.apply ? revision : undefined, title,
        actors:actors.map(({ id, name })=>({ id, name })), scenes:selected,
      } }
    }
    case 'studio_voices': return api('voices')
    case 'studio_dub': {
      if (args.preflight && args.confirm) throw new Error('预检和合成请分开执行')
      if (args.exportMp4 && args.sceneId) throw new Error('配音后导出仅支持整个工程')
      return api('dub', { ...args, confirm: args.confirm === true })
    }
    case 'studio_export': {
      const { format, height = 720, fps = 24 } = args
      return api('export', { project: await read(args.id), format, height, fps })
    }
    case 'studio_cancel': return api('cancel', { id: args.id })
    case 'studio_status': return downloadable(await api('jobs/' + args.id))
    case 'studio_outputs': {
      const results = await api('exports?projectId='+encodeURIComponent(args.id))
      const outputs = { exports:results.map(downloadable) }
      if (args.checkVideo) outputs.video = await api('export/check',{})
      return outputs
    }
  }
}

export async function dispatch(line, port = resolvePort()) {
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
    capabilities: { tools: {} }, serverInfo: { name: 'starcurtain', version: '0.5.0' },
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

export async function serveStdio() {
  const port = resolvePort()
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    const reply = await dispatch(line,port)
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n')
  }
}
if (import.meta.main) await serveStdio()
