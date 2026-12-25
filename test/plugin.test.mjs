import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

const root = join(import.meta.dirname,'..')
const json = async path => JSON.parse(await readFile(join(root,path),'utf8'))

async function pluginEndpoint() {
  const marketplace = await json('.agents/plugins/marketplace.json')
  const entry = marketplace.plugins.find(p=>p.name==='starcurtain')
  assert.deepEqual(entry.source,{source:'local',path:'./plugins/starcurtain'})
  const path = entry.source.path
  const manifest = await json(path+'/plugin.json')
  assert.equal(manifest.name,entry.name)
  assert.match(manifest.version,/^\d+\.\d+\.\d+/)
  const config = await json(path+'/mcp.json')
  const server = config.mcpServers[manifest.name]
  assert.equal(server.type,'streamable-http')
  assert.equal(server.url,'http://127.0.0.1:3326/mcp')
  return new URL(server.url)
}

test('local marketplace entry points to the bundled MCP transport and director skill', async () => {
  await pluginEndpoint()
  const skill = await readFile(join(root,'plugins/starcurtain/skills/story-director/SKILL.md'),'utf8')
  assert.match(skill,/^name: story-director\s*$/m)
  assert.match(skill,/studio_author/)
})

test('plugin HTTP handshake, request guards, manual direction and CLI share a local project', {timeout:30000}, async t => {
  const endpoint = await pluginEndpoint()
  const cwd = await mkdtemp(join(tmpdir(),'starcurtain-plugin-'))
  let child
  t.after(async()=>{
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child,'exit')
      child.kill()
      await stopped
    }
    await rm(cwd,{recursive:true,force:true,maxRetries:3})
  })
  const modules = (await readdir(root)).filter(name=>name.endsWith('.mjs'))
  for (const name of [...modules,'public','example.txt']) {
    await cp(join(root,name),join(cwd,name),{recursive:true})
  }
  const env = {...process.env,STUDIO_PORT:'0',STUDIO_AI_URL:'',STUDIO_AI_MODEL:'',STUDIO_AI_KEY:''}
  child = spawn(process.execPath,['server.mjs'],{cwd,env,windowsHide:true,stdio:['ignore','pipe','inherit']})
  const [ready] = await once(child.stdout,'data',{signal:AbortSignal.timeout(8000)})
  const address = new URL(ready.toString().trim().split(/\s+/).at(-1))
  assert.equal(address.hostname,endpoint.hostname)
  assert.ok(address.port)
  endpoint.port = address.port
  assert.deepEqual(await fetch(address.origin+'/api/author').then(r=>r.json()),{configured:false})

  const version = '2025-06-18'
  function post(payload, headers={}) {
    return fetch(endpoint,{
      method:'POST', body:JSON.stringify({jsonrpc:'2.0',...payload}),
      headers:{accept:'application/json, text/event-stream','content-type':'application/json; charset=utf-8',...headers},
    })
  }
  let id=0
  async function rpc(method,params) {
    const requestId=++id
    const response = await post({id:requestId,method,params},method==='initialize'?{}:{'MCP-Protocol-Version':version})
    assert.equal(response.status,200)
    const data = await response.json()
    assert.equal(data.jsonrpc,'2.0')
    assert.equal(data.id,requestId)
    assert.equal(data.error,undefined)
    return data.result
  }
  async function call(name,args) {
    const result = await rpc('tools/call',{name,arguments:args})
    assert.ok(!result.isError,result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const init = await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'local-test',version:'1'}})
  assert.equal(init.protocolVersion,version)
  assert.equal(init.serverInfo.name,'starcurtain')
  assert.ok(init.capabilities.tools)
  const notification = await post({method:'notifications/initialized'},{'MCP-Protocol-Version':version})
  assert.equal(notification.status,202)
  assert.equal(await notification.text(),'')
  const get = await fetch(endpoint)
  assert.equal(get.status,405)
  assert.equal(get.headers.get('Allow'),'POST')
  const ping = {id:0,method:'ping'}
  assert.equal((await post(ping,{Origin:'https://other.invalid'})).status,403)
  assert.equal((await post(ping,{'MCP-Protocol-Version':'unsupported'})).status,400)
  assert.equal((await post(ping,{'content-type':'text/plain'})).status,415)
  const {tools} = await rpc('tools/list',{})
  const spec = tools.find(tool=>tool.name==='studio_author')
  assert.ok(spec.inputSchema.properties.mode.enum.includes('directAll'))
  assert.equal(Object.hasOwn(spec.inputSchema.properties,'confirm'),false)
  const original = await call('studio_create',{title:'车站',script:'# 站台\n你：早到了？\n阿蓝：正好。\n# 大厅\n阿蓝：带伞了吗？\n你：在包里。'})
  const input = {id:original.id,revision:original.revision,mode:'directAll',replies:[]}
  const read = () => call('studio_read',{id:original.id})
  const cue = {emotion:'thinking',motion:'nod',reaction:'happy',shot:'medium',direction:'等对方应答。',pause:.6}
  for (const scene of original.scenes) {
    const step = await call('studio_author',input)
    assert.equal(step.sceneId,scene.id)
    assert.equal(step.messages.length,2)
    input.replies.push({sceneId:scene.id,lines:scene.lines.map(({id})=>({id,...cue}))})
  }
  const preview = await call('studio_author',input)
  assert.equal(preview.applied,false)
  assert.equal(preview.project.scenes.length,2)
  assert.deepEqual(await read(),original)
  const applied = await call('studio_author',{...input,apply:true})
  assert.equal(applied.applied,true)
  const saved = await read()
  assert.notEqual(saved.revision,original.revision)
  assert.equal(saved.revision,applied.project.revision)
  assert.deepEqual(saved.scenes,preview.project.scenes)
  assert.ok(saved.scenes.every(s=>s.lines.every(l=>l.direction===cue.direction)))
  const {stdout} = await promisify(execFile)(process.execPath,['cli.mjs','read','--id',saved.id],{
    cwd, env:{...env,STUDIO_PORT:endpoint.port}, windowsHide:true, timeout:8000,
  })
  assert.deepEqual(JSON.parse(stdout),saved)
})
