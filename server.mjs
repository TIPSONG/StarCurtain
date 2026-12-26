import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createReadStream,existsSync} from 'node:fs'
import {stat,writeFile,unlink} from 'node:fs/promises'
import {join,extname,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {root,mediaDir,exportsDir,init,listProjects,readProject,saveProject,validate,upload,validName} from './project.mjs'
import {audit,timeline} from './public/director.mjs'
import {srt} from './public/shared.mjs'
import {renderMovie} from './export.mjs'
import {voices,explainVoice} from './voices.mjs'
import {dub} from './dubbing.mjs'
import {author, modelConfig} from './author.mjs'
import {dispatch, versions} from './mcp.mjs'

if(existsSync(join(root,'.env')))process.loadEnvFile(join(root,'.env'))
let port=Number(process.env.STUDIO_PORT||3326)
let origin='http://127.0.0.1:'+port
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.flac':'audio/flac','.ogg':'audio/ogg','.mp4':'video/mp4','.srt':'application/x-subrip','.zip':'application/zip'}
const jobs=new Map()
let current
function send(res,value,code=200){
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(value))
}
async function body(req,limit=5*1024*1024){
  const parts=[]
  let size=0
  for await(const buffer of req){
    size+=buffer.length
    if(size>limit)throw new Error('文件太大，最大 '+limit/1024/1024+' MB')
    parts.push(buffer)
  }
  return Buffer.concat(parts)
}
async function file(req,res,dir,name){
  const type=types[extname(name).toLowerCase()]
  if(!validName(name)||!type)return send(res,{error:'文件不存在'},404)
  const file=join(dir,name)
  const {size}=await stat(file)
  const headers={'Content-Type':type,'Content-Length':size,'Accept-Ranges':'bytes'}
  if(dir===exportsDir)headers['Content-Disposition']='attachment; filename="'+name+'"'
  if(dir===mediaDir)headers['Cache-Control']='private,max-age=86400'
  const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'')
  let start=0,end=size-1
  if(match){
    start=+match[1]
    if(match[2])end=Math.min(end,+match[2])
    if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return}
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size
    headers['Content-Length']=end-start+1
  }
  res.writeHead(match?206:200,headers)
  if(req.method==='HEAD')return res.end()
  const stream=createReadStream(file,{start,end})
  res.on('close',()=>stream.destroy())
  stream.on('error',()=>res.destroy()).pipe(res)
}
async function native(project,output,signal){
  const home=resolve(process.env.ANIMAVN_HOME||join(root,'..'))
  if(!existsSync(join(home,'AnimaBackend')))throw new Error('未找到 AnimaVN，请在 .env 中设置 ANIMAVN_HOME')
  const python=process.env.PYTHON_PATH||join(home,'python','python.exe')
  const input=output+'.tmp'
  await writeFile(input,JSON.stringify(project),{flag:'wx'})
  try{
    await promisify(execFile)(python,['-B','-X','utf8',join(root,'native.py'),input,output],{signal,windowsHide:true,timeout:180000})
  }catch(e){
    let message=e.stderr||e.message
    try{message=JSON.parse(e.stderr).error||message}catch{}
    throw new Error(message)
  }
  finally{await unlink(input)}
}
function runJob(kind,details,run){
  if(current)throw new Error('已有配音或导出任务正在执行，请稍等')
  const id=randomUUID()
  const job={id,kind,status:'running',progress:0,...details}
  if(jobs.size>=100)jobs.delete(jobs.keys().next().value)
  jobs.set(id,job)
  current={id,controller:new AbortController()}
  const {signal}=current.controller
  run(job,signal).then(()=>{
    job.status='done'
    job.progress=1
  }).catch(e=>{
    job.status=signal.aborted?'cancelled':'failed'
    job.error=signal.aborted?'任务已取消':e.message
    if(job.errors&&!signal.aborted)job.errors.push({lineId:job.activeLineId||'',error:job.error})
  }).finally(()=>{current=null})
  return job
}
// Shared by standalone exports and the second phase of a voice job. Checking
// before queuing prevents a known export error from incurring synthesis costs.
function prepareExport({project,format,height=720,fps=24}){
  validate(project)
  if(project.revision&&readProject(project.id).revision!==project.revision)
    throw new Error('工程已在别处更新，请重新打开导出面板')
  if(!['mp4','zip','srt'].includes(format)||![720,1080].includes(height)||![24,30].includes(fps))throw new Error('导出参数无效')
  const error=audit(project).find(i=>i.level==='error')
  if(error)throw new Error(error.message)
  return async(job,signal)=>{
    signal.throwIfAborted()
    const name='scene-'+job.id+'.'+format,output=join(exportsDir,name)
    const start=job.progress
    const onProgress=v=>{job.progress=Math.min(start+(1-start)*v,.99)}
    if(format==='mp4')await renderMovie({project,origin,output,width:height*16/9,height,fps,onProgress,signal})
    if(format==='zip')await native(project,output,signal)
    if(format==='srt')await writeFile(output,'\uFEFF'+srt(project,timeline(project)))
    if(signal.aborted){
      await unlink(output)
      signal.throwIfAborted()
    }
    job.url='/exports/'+name
  }
}
function startJob(input){
  const render=prepareExport(input)
  return runJob('export',{projectId:input.project.id,format:input.format},render)
}
async function voiceRequest(res,input){
  const controller=new AbortController()
  if(res.destroyed)return
  const cancel=()=>controller.abort()
  res.once('close',cancel)
  try{
    const result=await voices(input,controller.signal)
    if(!res.destroyed)send(res,result)
  }catch(e){
    if(!res.destroyed)send(res,{error:e.message},e.status||400)
  }finally{res.off('close',cancel)}
}
async function handler(req,res){
  const {method,headers}=req
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(headers.host)||headers.origin&&headers.origin!=='http://'+headers.host||headers['sec-fetch-site']==='cross-site')return send(res,{error:'仅供本机使用'},403)
  const {pathname,searchParams}=new URL(req.url,origin)
  const [,first,name,ident]=pathname.split('/')
  // Stateless Streamable HTTP. The desktop plugin connects to the same
  // loopback-only service and uses precisely the same tool gate as stdio.
  if(pathname==='/mcp'){
    if(method!=='POST'){
      res.writeHead(405,{Allow:'POST'})
      return res.end()
    }
    if(!/^application\/json(?:\s*;|$)/i.test(headers['content-type']||''))return send(res,{error:'需要 JSON 请求'},415)
    const version=headers['mcp-protocol-version']
    if(version!==undefined&&!versions.includes(version))return send(res,{error:'不支持的 MCP 版本'},400)
    const reply=await dispatch((await body(req)).toString('utf8'),port)
    if(reply===undefined){res.writeHead(202);return res.end()}
    return send(res,reply,[-32700,-32600].includes(reply.error?.code)?400:200)
  }
  if(method==='GET'||method==='HEAD'){
    if(pathname==='/api/projects')return send(res,listProjects())
    if(first==='api'&&name==='projects'&&ident)return send(res,readProject(ident))
    if(first==='api'&&name==='jobs'&&jobs.has(ident))return send(res,jobs.get(ident))
    if(pathname==='/api/jobs/current')return send(res,current?jobs.get(current.id):null)
    if(pathname==='/api/voices')return voiceRequest(res)
    if(pathname==='/api/author')return send(res,modelConfig())
    if(first==='media')return file(req,res,mediaDir,name)
    if(first==='exports')return file(req,res,exportsDir,name)
    if(!name&&first!=='api')return file(req,res,join(root,'public'),first||'index.html')
  }
  if(method==='POST'){
    if(pathname==='/api/upload')return send(res,upload(await body(req,40*1024*1024),searchParams.get('kind')))
    const input=JSON.parse(await body(req))
    if(pathname==='/api/projects')return send(res,saveProject(input))
    if(pathname==='/api/author'){
      if(!headers['content-type']?.startsWith('application/json'))return send(res,{error:'需要 JSON 请求'},415)
      const controller=new AbortController()
      res.once('close',()=>controller.abort())
      const step=await author(input,{readProject,saveProject,validate},controller.signal)
      if(!res.destroyed)send(res,step)
      return
    }
    if(pathname==='/api/export')return send(res,startJob(input))
    if(pathname==='/api/dub'){
      const controller=new AbortController()
      if(input.preflight===true)res.once('close',()=>controller.abort())
      const result=await dub(input,{readProject,saveProject,voices,explainVoice,runJob,prepareExport,signal:controller.signal})
      if(!res.destroyed)send(res,result)
      return
    }
    if(pathname==='/api/voice')return voiceRequest(res,input)
    if(pathname==='/api/cancel'&&current&&current.id===input.id){current.controller.abort();return send(res,{ok:true})}
  }
  send(res,{error:'找不到该资源'},404)
}
init()
const server=createServer((req,res)=>handler(req,res).catch(e=>{
  if(!res.headersSent)send(res,{error:e.code==='ENOENT'?'未找到文件':e.message},e.code==='ENOENT'?404:400)
  else res.destroy()
}))
function openBrowser(){
  if(process.argv.includes('--open')&&process.platform==='win32')execFile('explorer.exe',[origin],{windowsHide:true},()=>{})
}
server.listen(port,'127.0.0.1',()=>{
  port=server.address().port
  origin='http://127.0.0.1:'+port
  console.log('StarCurtain  '+origin)
  openBrowser()
})
server.on('error',async e=>{
  if(e.code==='EADDRINUSE'){
    try{
      const r=await fetch(origin+'/api/projects',{redirect:'error',signal:AbortSignal.timeout(1500)})
      if(r.ok&&Array.isArray(await r.json())){console.log('StarCurtain  '+origin);openBrowser();return}
    }catch{}
  }
  console.error(e.code==='EADDRINUSE'?'端口占用，请检查 '+origin:e.message)
  process.exitCode=1
})
