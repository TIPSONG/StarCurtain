import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {cp,mkdtemp,readdir,rm} from 'node:fs/promises'
import {createRequire} from 'node:module'

export async function studio(t, {root=join(import.meta.dirname,'../..'), service, env={}}={}) {
  const dir=await mkdtemp(join(tmpdir(),'starcurtain-isolated-'))
  let child, browser, origin
  async function stop(){
    if (child && child.exitCode===null) {
      const closed=once(child,'exit')
      child.kill()
      await closed
    }
    child=undefined
  }
  t.after(async()=>{
    await browser?.close()
    await stop()
    await rm(dir,{recursive:true,force:true,maxRetries:4})
  })
  for (const file of await readdir(root)) {
    if (file.endsWith('.mjs') || ['public','example.txt','native.py'].includes(file))
      await cp(join(root,file),join(dir,file),{recursive:true})
  }
  const preload=service?['--import',pathToFileURL(join(root,'test/fixtures',service+'-service.mjs')).href]:[]
  async function restart(){
    await stop()
    child=spawn(process.execPath,[...preload,'server.mjs'],{
      cwd:dir,windowsHide:true,stdio:['ignore','pipe','inherit'],
      env:{...process.env,STUDIO_PORT:'0',STUDIO_AI_URL:'',STUDIO_AI_MODEL:'',STUDIO_AI_KEY:'',...env},
    })
    const [line]=await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)})
    origin=new URL(line.toString().trim().split(/\s+/).at(-1)).origin
    return origin
  }
  await restart()
  const request=(path,body)=>fetch(origin+'/api/'+path,body===undefined?{}:
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  const api=async (path,body)=>{
    const response=await request(path,body)
    const result=await response.json()
    if(!response.ok)throw new Error(result.error)
    return result
  }
  const errors=[]
  async function open(id='example',viewport={width:1440,height:900}) {
    const require=createRequire(import.meta.url)
    const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')
    browser??=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH})
    const page=await browser.newPage({viewport})
    page.setDefaultTimeout(10000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(key=>{if(!localStorage.getItem('star-project'))localStorage.setItem('star-project',key)},id)
    await page.goto(origin)
    await page.waitForSelector('#count:not(:empty),#status[data-state=error]',{state:'attached'})
    if(!await page.textContent('#count'))throw new Error('Studio failed to open: '+await page.textContent('#toast'))
    return page
  }
  return {dir,get origin(){return origin},api,request,errors,open,restart}
}
