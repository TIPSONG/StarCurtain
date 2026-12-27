import {indexAt,timecode} from './shared.mjs'

// Keep long projects below browser layout limits. All calculations, including
// pointer seeks, use the same effective scale and absolute project time.
export function trackScale(duration,zoom) {
  return Math.min(zoom,12_000_000 / Math.max(1,duration))
}

export function trackWindow(tl,scale,left,width) {
  const pad=Math.max(width*.8,360)
  const start=Math.max(0,(left-pad)/scale)
  const end=Math.min(tl.duration,(left+width+pad)/scale)
  const first=indexAt(tl,start),last=indexAt(tl,end)
  const interval=[2,5,10,15,30,60].find(step=>step*scale>=68)||60
  return {start,end,first,last,interval}
}

export function createTracks({rail,timeline,clip,seek,pause}) {
  let tl,scale,selected,range,spokenTime
  const cursor=document.createElement('div')
  const ruler=document.createElement('div')
  const shots=document.createElement('div')
  cursor.id='cursor'
  ruler.id='ruler'
  shots.id='shots'
  timeline.replaceChildren(ruler,shots,cursor)
  function paint(left=rail.scrollLeft) {
    if(!tl)return
    const width=rail.clientWidth
    const right=left+width
    if(range && (range.start===0 || left>=range.start*scale+120)
      && (range.end===tl.duration || right<=range.end*scale-120))return
    range=trackWindow(tl,scale,left,width)
    const {first,last,start,end,interval}=range
    let labels='',html=''
    for(let tick=Math.floor(start/interval)*interval;tick<end;tick+=interval)
      labels+='<small style="left:'+tick*scale+'px">'+timecode(tick,false)+'</small>'
    for(let i=first;i<=last;i++)html+=clip(tl.entries[i],i,i===selected,scale)
    ruler.style.backgroundSize=scale+'px 5px'
    ruler.innerHTML=labels
    shots.innerHTML=html
  }
  function move(now,index) {
    if(!tl)return
    if(selected!==index) {
      selected=index
      shots.querySelector('.clip.on')?.classList.remove('on')
      shots.querySelector('[data-idx="'+selected+'"]')?.classList.add('on')
    }
    const x=now*scale,width=rail.clientWidth
    cursor.style.transform='translateX('+x+'px)'
    const tenth=Math.round(now*10)/10
    if(spokenTime!==tenth){
      spokenTime=tenth
      timeline.setAttribute('aria-valuenow',String(Math.min(tenth,tl.duration)))
      timeline.setAttribute('aria-valuetext',timecode(now))
    }
    const left=rail.scrollLeft
    if(width && (x<left || x>left+width-10)) {
      rail.scrollLeft=Math.max(0,x-width*.25)
      paint()
    }
  }
  function drag(e) {
    if(!tl)return
    const bounds=timeline.getBoundingClientRect()
    seek((e.clientX-bounds.left)/scale)
  }
  timeline.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return
    timeline.setPointerCapture(e.pointerId)
    if(e.pointerType!=='touch'){pause();drag(e)}
  }
  // On touch, allow a horizontal pan without moving playback to the first
  // touched frame. The browser cancels pointer events when the pan takes over.
  timeline.onpointermove=e=>{
    if(e.pointerType!=='touch'&&timeline.hasPointerCapture(e.pointerId))drag(e)
  }
  timeline.onpointerup=e=>{
    if(e.pointerType==='touch'&&timeline.hasPointerCapture(e.pointerId)){pause();drag(e)}
  }
  timeline.onkeydown=e=>{
    if(!tl||!['Home','End'].includes(e.key))return
    e.preventDefault()
    pause()
    seek(e.key==='Home'?0:tl.duration)
  }
  rail.addEventListener('scroll',()=>paint(),{passive:true})
  new ResizeObserver(()=>paint()).observe(rail)
  return {
    update(model,index,zoom,now) {
      tl=model;selected=index;range=null;spokenTime=undefined
      timeline.setAttribute('aria-valuemax',String(tl.duration))
      scale=trackScale(tl.duration,zoom)
      timeline.style.width=(tl.duration*scale)+'px'
      move(now,index)
      paint()
    },
    move,
    edit(line,unbind) {
      const current=shots.querySelector('.clip.on')
      if(!current)return
      current.title=line.text
      const subtitle=current.querySelector('.video small')
      if(subtitle)subtitle.textContent=line.text
      if(unbind) {
        const audio=current.querySelector('.audio')
        audio.style.width='0'
        audio.replaceChildren()
      }
    },
  }
}
