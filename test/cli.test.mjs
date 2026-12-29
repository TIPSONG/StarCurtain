import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import test from 'node:test'

const root = join(import.meta.dirname,'..')
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'starcurtain-cli-'))
  let service
  t.after(async()=>{
    if (service?.exitCode === null && service.pid) {
      const exit = once(service,'exit')
      service.kill()
      await exit
    }
    await rm(dir,{recursive:true,force:true,maxRetries:3})
  })
  for (const file of ['cli.mjs','mcp.mjs','public']) {
    await cp(join(root,file),join(dir,file),{recursive:true})
  }
  async function run(args, { input='', port, fail=false }={}) {
    const env = {...process.env}
    delete env.STUDIO_PORT
    if (port !== undefined) env.STUDIO_PORT = String(port)
    const child = spawn(process.execPath,[join(dir,'cli.mjs'),...args],{
      windowsHide:true, env, cwd:tmpdir(), timeout:10000,
    })
    const finished = once(child,'close')
    const out = text(child.stdout), err = text(child.stderr)
    child.stdin.end(input)
    const [code] = await finished
    const stdout = await out, stderr = await err
    assert.equal(code,fail?1:0,stderr||stdout)
    assert.equal(fail?stdout:stderr,'')
    assert.doesNotMatch(stdout+stderr,/PRIVATE_MARKER/)
    return JSON.parse(fail?stderr:stdout)
  }
  async function start() {
    const modules=(await readdir(root)).filter(name=>name.endsWith('.mjs'))
    for (const name of ['example.txt',...modules]) {
      await cp(join(root,name),join(dir,name))
    }
    service = spawn(process.execPath,['server.mjs'],{
      windowsHide:true,cwd:dir,stdio:['ignore','pipe','inherit'],
      env:{...process.env,STUDIO_PORT:'0',STUDIO_AI_KEY:'',STUDIO_AI_MODEL:'',STUDIO_AI_URL:''},
    })
    const [info] = await once(service.stdout,'data',{signal:AbortSignal.timeout(8000)})
    return new URL(String(info).trim().split(/\s+/).at(-1)).port
  }
  return { run, dir, start }
}

test('CLI discovers live schemas, serves stdio and rejects implicit writes before connecting', async t => {
  const { run } = await fixture(t)
  const { tools } = await run(['tools'])
  assert.deepEqual((await run(['--help'])).commands,tools.map(s=>s.name.slice(7)))
  const author = tools.find(s=>s.name==='studio_author')
  assert.deepEqual(await run(['schema','author']),author)
  assert.deepEqual(await run(['help','studio_author']),author)
  assert.deepEqual(await run(['author','--help']),author)
  const line = JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/list' })
  assert.deepEqual((await run(['mcp'],{input:line+'\n'})).result.tools,tools)
  const dub = ['dub','--id','p','--revision','1']
  for (const args of [
    [...dub,'--confirm'], [...dub,'--confirm','1'], [...dub,'--confirm=true','--confirm=false'],
    [...dub,'--overwrite','true'], ['read','--id','../projects'], ['create','{"PRIVATE_MARKER"'],
    ['author','--stdin','--apply','true'], ['unknown'],
  ]) {
    const { error } = await run(args,{fail:true,port:0})
    assert.ok(error)
    assert.doesNotMatch(error,/STUDIO_PORT|启动/)
  }
})

test('CLI reads UTF-8 JSON, uses the project port, and preserves MCP privacy and consent defaults', async t => {
  const { run, dir } = await fixture(t)
  const requests = []
  const base = { id:'p', revision:'1', title:'车站', actors:[], scenes:[], memories:['PRIVATE_MARKER'] }
  const server = createServer(async (req,res) => {
    const raw = await text(req)
    const body = raw && JSON.parse(raw)
    requests.push({ path:req.url, body })
    const send = data => res.end(JSON.stringify(data))
    if (req.url === '/api/projects/p') return send(base)
    if (req.url === '/api/projects') return send(body || [{id:base.id}])
    if (req.url === '/api/dub') return send({preview:!body.confirm})
    if (req.url === '/api/author') return send({project:base})
    if (req.url === '/api/jobs/current') return send(null)
    res.writeHead(404)
    send({error:'unexpected request'})
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{ if (server.listening) server.close() })
  const { port } = server.address()
  await writeFile(join(dir,'.env'),'STUDIO_PORT='+port+'\nSTUDIO_AI_KEY=PRIVATE_MARKER\n')
  assert.deepEqual(await run(['list']),[{id:'p'}])
  const read = await run(['studio_read','--id=p'])
  assert.equal(read.title,base.title)
  assert.equal(read.memories,undefined)
  const file = join(dir,'台词 输入.json')
  await writeFile(file,'\uFEFF'+JSON.stringify({ title:'车站', script:'你：几点了？\n小满：六点。', templateId:'p' }))
  const created = await run(['create','--file',file])
  assert.equal(created.scenes[0].lines[0].text,'几点了？')
  assert.equal(created.memories,undefined)
  const input = JSON.stringify({ project:read })
  await run(['save','--stdin'],{input})
  assert.deepEqual(requests.at(-1).body.memories,base.memories)
  const plan = await run(['dub',JSON.stringify({id:'p',revision:'1'})])
  assert.equal(plan.preview,true)
  assert.equal(requests.at(-1).body.confirm,false)
  const preview = await run(['author','--mode','write','--id','p','--revision','1',
    '--stand-in','你','--count=2','--replies','[{"title":"六点"}]','--use-memories','false'])
  assert.equal(preview.applied,false)
  assert.deepEqual(requests.at(-1).body,{mode:'write',id:'p',revision:'1',standIn:'你',
    count:2,replies:[{title:'六点'}],useMemories:false})
  await writeFile(join(dir,'.env'),'STUDIO_PORT=0\n')
  assert.equal(await run(['status','--id','current'],{port}),null)
  await new Promise(resolve=>server.close(resolve))
  const result = await run(['list'],{fail:true,port})
  assert.match(result.error,/node server\.mjs/)
})

test('an external assistant can draft, approve and export through the CLI without a model account', async t => {
  const { run, start } = await fixture(t)
  const port = await start()
  const { id, revision } = await run(['read','--id','example'],{port})
  const args = { id, revision, mode:'write', count:1, idea:'末班车来了', replies:[] }
  const step = () => run(['author','--stdin'],{input:JSON.stringify(args),port})
  assert.equal((await step()).messages.length,2)
  args.replies.push({title:'末班车',scenes:[{title:'车站',beat:'小满请你上车。'}]})
  assert.equal((await step()).messages.length,2)
  const cue = {emotion:'happy',motion:'none',shot:'wide',reaction:'',pause:.3,direction:'向对方示意。'}
  args.replies.push({lines:[
    {...cue,speaker:'小满',text:'你上车吗？'}, {...cue,speaker:'你',text:'好，一起走。'},
  ]})
  assert.equal((await step()).applied,false)
  assert.equal((await run(['list'],{port})).length,1)
  args.apply = true
  const result = await step()
  assert.equal(result.applied,true)
  const draft = result.project.id
  assert.notEqual(draft,id)
  assert.equal((await run(['audit','--id',draft],{port})).lines,2)
  const job = await run(['export','--id',draft,'--format','srt'],{port})
  let status = job
  for (let i=0;i<15 && (i===0 || status.status==='running');i++)
    status = await run(['status','--id',job.id],{port})
  assert.equal(status.status,'done')
  assert.match(await (await fetch(status.url)).text(),/小满：你上车吗/)
  const outputs=await run(['outputs','--id',draft],{port})
  assert.equal(outputs.exports.length,1)
  assert.equal(outputs.exports[0].url,status.url)
  assert.equal(outputs.exports[0].revision,result.project.revision)
  assert.ok(outputs.exports[0].size>0)
  assert.equal(outputs.video,undefined)
  assert.deepEqual(await run(['outputs','--id',id],{port}),{exports:[]})
})
