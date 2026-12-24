import {prepareStage,preload,paint} from './stage.mjs'
const canvas=document.querySelector('canvas')
let tl
window.prepare=async(project,width,height)=>{
  canvas.width=width
  canvas.height=height
  tl=prepareStage(project)
  await preload(tl.entries)
  await document.fonts.ready
}
window.frameAt=time=>{
  paint(canvas,tl,time)
  return canvas.toDataURL('image/jpeg',.95)
}
