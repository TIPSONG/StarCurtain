import {prepareStage,preload,paint} from './stage.mjs'
import {indexAt} from './shared.mjs'
const canvas=document.querySelector('canvas')
let tl,first,limit
async function loadWindow(index,count=4){
  const entries=tl.entries.slice(index,index+count)
  await preload(entries)
  first=index
  limit=index+entries.length
}
window.prepare=async(project,width,height,{streaming=false}={})=>{
  canvas.width=width
  canvas.height=height
  tl=prepareStage(project)
  await loadWindow(0,streaming?4:tl.entries.length)
  await document.fonts.ready
}
window.frameAt=time=>{
  paint(canvas,tl,time)
  return canvas.toDataURL('image/jpeg',.95)
}
window.frameRun=async(index,fps)=>{
  const time=index/fps
  const shot=indexAt(tl,time)
  if(shot<first||shot>=limit)await loadWindow(shot)
  const until=paint(canvas,tl,time)
  // Round down: a fractional boundary costs at most one extra sample and
  // cannot move a page change or a new gesture past its original frame.
  return {data:canvas.toDataURL('image/jpeg',.95),repeat:Math.max(1,Math.floor(until*fps)-index)}
}
