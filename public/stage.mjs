import {timeline} from './director.mjs'
import {sunset} from './sunset.mjs'
import {indexAt,picture,media,castIndex,sceneCast,speakerCloseUp} from './shared.mjs'

const cache=new Map()
function load(file){
  const hit=cache.get(file)
  if(hit){
    cache.delete(file)
    cache.set(file,hit)
    return hit.ready
  }
  const img=new Image()
  img.src=media(file)
  const ready=img.decode().catch(()=>{
    if(cache.get(file)?.img===img)cache.delete(file)
    throw new Error('无法读取图片 '+file)
  })
  cache.set(file,{img,ready})
  return ready
}
function cover(ctx,img){
  const factor=Math.max(1920/img.width,1080/img.height)
  ctx.drawImage(img,(1920-img.width*factor)/2,(1080-img.height*factor)/2,img.width*factor,img.height*factor)
}
export function prepareStage(project){
  const tl=timeline(project)
  const actors=castIndex(project),lastMood=new Map()
  let cast
  for(const entry of tl.entries){
    const {line,scene}=entry
    if(entry.lineIndex===0){
      cast=sceneCast(project,scene,actors)
      lastMood.clear()
    }
    const actor=actors.get(line.speaker)?.actor
    const portraits=cast.get(line).map((a,i,pair)=>{
      const active=a===actor
      return {actor:a,active,x:pair.length===1?960:(i?1320:600),
        file:picture(a,active?line.emotion:line.reaction||lastMood.get(a.id))}
    })
    if(actor)lastMood.set(actor.id,line.emotion)
    entry.portraits=portraits
    entry.actor=actor
    entry.assets=[scene.bg,...portraits.map(p=>p.file)].filter(Boolean)
  }
  return tl
}
export function preload(entries){
  const files=new Set(entries.flatMap(e=>e.assets))
  const ready=Promise.all([...files].map(load))
  // The preview holds the current shot plus three ahead (up to 3 images each).
  // Never evict files in the requested window, including larger custom batches.
  while(cache.size>Math.max(12,files.size))cache.delete(cache.keys().next().value)
  return ready
}
const font=(weight,size)=>weight+' '+size+'px "Microsoft YaHei UI","Microsoft YaHei",sans-serif'
const lastCaption=new WeakMap()
function wrap(ctx,text){
  const hit=lastCaption.get(ctx)
  if(hit&&hit.text===text&&hit.font===ctx.font)return hit.chunks
  const chunks=[]
  for(const paragraph of text.split(/\r?\n/)){
    let row=''
    for(const c of paragraph){
      if(row&&ctx.measureText(row+c).width>1560&&!/[！。，、？：；’”」）]/u.test(c)){chunks.push(row);row=''}
      row+=c
    }
    if(row)chunks.push(row)
  }
  lastCaption.set(ctx,{text,font:ctx.font,chunks})
  return chunks
}
export function paint(canvas,tl,time,{captions=true}={}){
  const entry=tl.entries[indexAt(tl,time)]
  if(!entry)return
  const {line,scene,actor,portraits,start}=entry
  const g=canvas.getContext('2d',{alpha:false})
  g.setTransform(canvas.width/1920,0,0,canvas.height/1080,0,0)
  const dt=Math.max(0,time-start), t=dt/line.duration
  const bg=cache.get(scene.bg)?.img
  let moving=!!bg?.naturalWidth||scene.backdrop==='sunset'
  if(bg?.naturalWidth){
    g.save()
    // Replace the previous frame, including any transparent parts of this backdrop.
    g.globalCompositeOperation='copy'
    const z=1.015+t*.018
    g.translate(960,540);g.scale(z,z);g.translate(-960,-540)
    cover(g,bg)
    g.restore()
    g.fillStyle='rgba(22,14,38,0.16)'
  }else if(scene.backdrop==='sunset'){
    sunset(g,time)
    g.fillStyle='transparent'
  }else{
    const grad=g.createLinearGradient(0,0,1920,1080)
    grad.addColorStop(0,'#424369');grad.addColorStop(1,'#141728')
    g.fillStyle=grad
  }
  g.fillRect(0,0,1920,1080)
  const focus=speakerCloseUp(entry)
  for(const p of portraits){
    if(focus&&!p.active)continue
    const img=cache.get(p.file)?.img
    if(!img?.naturalWidth)continue
    const zoom=focus?1.43:line.shot==='wide'?.82:1
    const h=(p.actor.scale||1.42)*1080*zoom
    const w=img.width*h/img.height
    let x=(focus?960:p.x)+(p.actor.offsetX||0)*zoom
    let y= (focus?5:57)+(p.actor.offsetY||0)*zoom
    let angle=0
    if(p.active){
      const u=Math.min(1,dt/(line.motion==='lean'?.75:.66))
      if(line.motion!=='none'&&u<1)moving=true
      const f=Math.sin(u*Math.PI)
      if(line.motion==='nod')y+=24*f*f
      if(line.motion==='bounce')y-=43*f
      if(line.motion==='shake')x+=30*Math.sin(u*5*Math.PI)*f
      if(line.motion==='lean')angle=.037*Math.sin(u*Math.PI/2)
    }
    g.save()
    g.translate(x,900);g.rotate(angle)
    g.drawImage(img,-w/2,y-900,w,h)
    g.restore()
  }
  if(!captions)return moving?time:entry.end
  const shade=g.createLinearGradient(0,626,0,1080)
  shade.addColorStop(0,'rgba(10,7,25,0)')
  shade.addColorStop(.48,'rgba(10,8,24,.79)')
  shade.addColorStop(1,'rgba(9,9,24,.97)')
  g.fillStyle=shade;g.fillRect(0,626,1920,454)
  g.font=font(500,49)
  const rows=wrap(g,line.text)
  const pages=Math.max(1,Math.ceil(rows.length/2))
  const page=Math.min(pages-1,Math.floor(t*pages))
  const color=actor?.color||'#d9ceff'
  g.fillStyle=color
  g.fillRect(150,801,7,46)
  g.font=font(700,46)
  g.shadowColor='#0c091b';g.shadowBlur=9
  g.fillText(actor?.name||'旁白',183,839)
  g.fillStyle='#fff';g.font=font(500,49)
  rows.slice(page*2,page*2+2).forEach((row,i)=>g.fillText(row,150,925+70*i,1660))
  g.shadowBlur=0
  g.fillStyle=color
  g.beginPath();g.moveTo(1740,984);g.lineTo(1775,984);g.lineTo(1757,1003);g.fill()
  // A static shot can reuse this exact frame only until the next caption page.
  return moving?time:Math.min(entry.end,start+line.duration*(page+1)/pages)
}
