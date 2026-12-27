// node benchmarks/editor.mjs [trusted StarCurtain source directory]
// Use the same browser and machine for comparisons. Timings cover synchronous
// editor work and forced layout, excluding paint, the debounce and disk writes.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {parseScript} from '../public/director.mjs'
import {studio} from '../test/helpers/studio.mjs'

function exercise(){
  const $=selector=>document.querySelector(selector)
  function layout(){
    return document.body.offsetWidth+$('#script').scrollHeight+$('#timeline').offsetWidth
  }
  function median(action,n=7){
    const samples=[]
    for(let i=0;i<n;i++){
      const start=performance.now()
      action(i)
      layout()
      samples.push(performance.now()-start)
    }
    return Number(samples.sort((a,b)=>a-b)[Math.floor(n/2)].toFixed(2))
  }
  layout()
  const nodes=document.querySelectorAll('*').length
  const zoomMs=median(i=>{
    $('#zoom').value=[10,72,12,65,24,48,24][i]
    $('#zoom').dispatchEvent(new Event('input',{bubbles:true}))
  })
  const shotMs=median(i=>$('[data-act=shot][data-value='+(i%2?'medium':'close')+']').click())
  const lockMs=median(()=>$('#lock').click(),5)
  const typeMs=median(()=>{
    const field=$('[data-field=text]')
    field.value+='。'
    field.dispatchEvent(new Event('input',{bubbles:true}))
  },9)
  return {nodes,zoomMs,shotMs,lockMs,typeMs}
}

const root=resolve(process.argv[2]||resolve(import.meta.dirname,'..'))
let cleanup
try{
  const {api,open,errors}=await studio({after:fn=>{cleanup=fn}},{root})
  const results=[]
  for(const lines of [20,1000,5000]){
    const script=Array.from({length:lines},(_,i)=>(i%100===0?'# 第'+(1+i/100)+'场 站台\n':'')+
      (i%2?'小满：一直往前走，你看那块灯牌。':'你：今天是第'+(i+1)+'天。')).join('\n')
    const id='benchmark'+lines
    const project=await api('projects',{id,title:'第七次日落 · 剪辑版',...parseScript(script)})
    const page=await open(id)
    const saving=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/api/projects'),{timeout:60000})
    const samples=await page.evaluate(exercise)
    const response=await saving
    assert.ok(response.ok())
    const sent=response.request().postDataBuffer().length
    const received=(await response.body()).length
    const saved=await api('projects/'+id)
    assert.notEqual(saved.revision,project.revision)
    assert.equal(saved.scenes[0].lines[0].text,project.scenes[0].lines[0].text+'。'.repeat(9))
    results.push({lines,...samples,sent,received})
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.table(results)
}finally{await cleanup?.()}
