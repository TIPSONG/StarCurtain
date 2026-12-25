#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { dispatch, serveStdio } from './mcp.mjs'

const help = new Set(['help', '--help', '-h'])
const short = name => name.replace(/^studio_/, '')

function parse(value) {
  try { return JSON.parse(value.replace(/^\uFEFF/, '')) }
  catch { throw new Error('请输入有效的 UTF-8 JSON。') }
}

async function readInput(file) {
  if (!file && process.stdin.isTTY) throw new Error('请将 JSON 通过管道传给 --stdin。')
  try {
    const data = file ? await readFile(file) : await buffer(process.stdin)
    return new TextDecoder('utf-8', { fatal:true }).decode(data)
  } catch {
    throw new Error('无法读取 UTF-8 JSON，请检查输入和文件路径。')
  }
}

// Decode only the command-line representation. MCP remains the authority for
// types, required fields, permissions and which project fields may be returned.
async function argumentsFor(args, properties) {
  if (args[0] === '--stdin' && args.length === 1) return parse(await readInput())
  if (args[0] === '--file' && args.length === 2 && args[1]) return parse(await readInput(args[1]))
  if (args.length === 1 && !args[0].startsWith('--')) return parse(args[0])
  const values = Object.create(null)
  for (let i = 0; i < args.length; i++) {
    const match = /^--([a-zA-Z][\w-]*)(?:=([\s\S]*))?$/.exec(args[i])
    if (!match) throw new Error('请使用单一 JSON 参数、--stdin、--file 路径或 --参数 值。')
    const key = match[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    if (!Object.hasOwn(properties, key)) throw new Error('未知参数 --' + match[1])
    if (Object.hasOwn(values, key)) throw new Error('重复参数 --' + match[1])
    const value = match[2] ?? args[++i]
    if (value === undefined || (match[2] === undefined && value.startsWith('--')))
      throw new Error('请显式指定 --' + match[1] + ' 的值。布尔参数使用 true 或 false。')
    values[key] = properties[key].type === 'string' ? value : parse(value)
  }
  return values
}

async function run([command, ...args]) {
  const { result:{ tools } } = await dispatch(JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/list' }))
  if (!command || (help.has(command) && !args.length)) {
    return {
      usage:'starcurtain <command> [--stdin | --file path | JSON | --key value ...]',
      commands:tools.map(t=>short(t.name)),
      help:'tools 列出所有工具。schema <command> 查看参数。也可使用 studio_ 前缀。mcp 启动 stdio 协议。',
      service:'先从项目目录运行 node server.mjs。CLI 不会启动工作台。未安装命令时可用 node cli.mjs。',
      authorization:'author 由调用者提供回复，无需模型密钥。实际保存需 apply=true，配音可能外发台词及计费，仅在用户明确授权后设置 confirm=true。',
      examples:['starcurtain read --id example','starcurtain author --stdin','starcurtain dub --file plan.json'],
    }
  }
  if (command === 'tools' && !args.length) return { tools }
  const schema = command === 'schema' || help.has(command)
  if (schema && args.length !== 1) throw new Error('请指定一个命令，例如 schema author。')
  const name = 'studio_' + short(schema ? args[0] : command)
  const spec = tools.find(t=>t.name===name)
  if (!spec) throw new Error('未知命令，请运行 starcurtain --help。')
  if (schema || (args.length === 1 && help.has(args[0]))) return spec
  const values = await argumentsFor(args, spec.inputSchema.properties)
  const reply = await dispatch(JSON.stringify({
    jsonrpc:'2.0', id:2, method:'tools/call', params:{ name, arguments:values },
  }))
  if (reply.error) throw new Error(reply.error.message)
  const content = reply.result.content[0].text
  if (reply.result.isError) {
    const hint = content.includes('确认 StarCurtain 已启动') ? ' 请先在项目目录运行 node server.mjs。' : ''
    throw new Error(content + hint)
  }
  return JSON.parse(content)
}

try {
  const args = process.argv.slice(2)
  if (args[0] === 'mcp' && args.length === 1) await serveStdio()
  else process.stdout.write(JSON.stringify(await run(args)) + '\n')
} catch (error) {
  process.stderr.write(JSON.stringify({error:error.message}) + '\n')
  process.exitCode = 1
}
