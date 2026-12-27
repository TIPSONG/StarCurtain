const normalize=text=>String(text??'').normalize('NFKC').toLowerCase()
const rowHeight=88, sectionHeight=42, virtualThreshold=100

// One row per line, including a scene heading on the first matching line.
// Keep the original timeline indices even when a search hides most rows.
function buildRows(entries,query) {
  const terms=normalize(query).trim().split(/\s+/).filter(Boolean)
  const number=terms.length===1 && /^#\d+$/.test(terms[0]) ? Number(terms[0].slice(1)) : null
  let height=0,previous
  const rows=[]
  const positions=new Map()
  for (let i=0;i<entries.length;i++) {
    const {line,scene,actor}=entries[i]
    if(number!==null) {
      if(i!==number-1)continue
    } else if(terms.length) {
      const text=normalize([line.text,line.ja,actor?.name||'旁白',scene.title].join('\n'))
      if(!terms.every(term=>text.includes(term)))continue
    }
    const heading=previous!==scene
    positions.set(i,rows.length)
    rows.push({index:i,top:height,heading})
    height+=rowHeight+(heading?sectionHeight:0)
    previous=scene
  }
  return {rows,positions,height}
}

function firstRowAt(rows,y) {
  let lo=0,hi=rows.length
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(rows[mid].top<=y)lo=mid+1
    else hi=mid
  }
  return Math.max(0,lo-1)
}

export function scriptList({list,search,makeRow,onJump}) {
  const input=search.querySelector('input')
  const matches=search.querySelector('output')
  const clear=search.querySelector('#find-clear')
  const controls=search.querySelector('.find-results')
  const prev=search.querySelector('#find-prev')
  const next=search.querySelector('#find-next')
  let entries=[],selected=0,query='',rows=[],positions,height=0
  let enabled=false,windowed=false,pendingReveal=false,from=-1,to=0
  const reset=()=>{from=-1;to=0}
  const spacer=px=>px>0?'<div aria-hidden="true" style="height:'+px+'px"></div>':''
  function paint(top=list.scrollTop) {
    if(!enabled)return
    let start=0,end=rows.length
    if(windowed) {
      const first=firstRowAt(rows,top)
      const last=firstRowAt(rows,top+list.clientHeight)+1
      if(from>=0 && (from===0 || first>=from+3) && (to===rows.length || last<=to-3))return
      start=Math.max(0,first-9)
      end=Math.min(rows.length,last+9)
    } else if(from===0 && to===end)return
    from=start;to=end
    if(!end) {
      list.innerHTML='<p class="no-lines">没有匹配的台词。试试角色名、场次名，或输入 #12 跳到第 12 句。</p>'
      return
    }
    let html=spacer(rows[start].top)
    for(let i=start;i<end;i++) {
      const {index,heading}=rows[i]
      html+=makeRow(entries[index],index,heading,index===selected)
    }
    if(end<rows.length)html+=spacer(height-rows[end].top)
    list.innerHTML=html
  }
  function count() {
    clear.hidden=controls.hidden=!query
    if(!query)return
    const pos=positions.get(selected)
    matches.textContent=pos==null?'匹配 '+rows.length+' 句':(pos+1)+' / '+rows.length+' 句'
    prev.disabled=next.disabled=!rows.length
  }
  function reveal() {
    if(!enabled)return
    pendingReveal=!list.clientHeight
    if(pendingReveal)return
    const pos=positions.get(selected)
    if(pos==null)return
    if(windowed) {
      const row=rows[pos],bottom=row.top+rowHeight+(row.heading?sectionHeight:0)
      let top=list.scrollTop
      if(top>row.top)top=row.top
      else if(top+list.clientHeight<bottom+6)top=Math.max(0,bottom+6-list.clientHeight)
      paint(top)
      list.scrollTop=top
    } else {
      list.querySelector('.active')?.scrollIntoView({block:'nearest'})
    }
  }
  function rebuild(follow) {
    ;({rows,positions,height}=buildRows(entries,query))
    windowed=rows.length>virtualThreshold
    list.classList.toggle('windowed',windowed)
    reset()
    if(!follow || !positions.has(selected))list.scrollTop=0
    paint()
    count()
    if(follow)reveal()
  }
  function setSearch(text) {
    if(input.value!==text)input.value=text
    query=text.trim()
    rebuild(!query)
  }
  function navigate(offset) {
    if(!rows.length)return
    const pos=positions.get(selected)
    const i=pos==null?(offset>0?0:rows.length-1):(pos+offset+rows.length)%rows.length
    onJump(rows[i].index)
    reveal()
  }
  input.oninput=()=>setSearch(input.value)
  input.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Enter'){e.preventDefault();navigate(e.shiftKey?-1:1)}
    if(e.key==='Escape'){e.preventDefault();setSearch('');input.blur()}
  }
  clear.onclick=()=>{setSearch('');input.focus()}
  prev.onclick=()=>navigate(-1)
  next.onclick=()=>navigate(1)
  list.addEventListener('scroll',()=>{if(windowed)paint()},{passive:true})
  // The first ResizeObserver callback can run *after* the user's first
  // scroll. Only follow a selection that was made while the pane was hidden.
  new ResizeObserver(()=>{
    if(!enabled||!list.clientHeight)return
    paint()
    if(pendingReveal)reveal()
  }).observe(list)
  return {
    update(tl,index,active) {
      entries=tl.entries;selected=index
      enabled=active
      search.hidden=!enabled
      if(enabled)rebuild(true)
      else {windowed=false;list.classList.remove('windowed')}
    },
    select(i) {
      selected=i
      if(!enabled)return
      const previous=list.querySelector('.active')
      const active=list.querySelector('.line[data-idx="'+selected+'"]')
      previous?.classList.remove('active')
      previous?.setAttribute('aria-pressed','false')
      active?.classList.add('active')
      active?.setAttribute('aria-pressed','true')
      reveal()
      count()
    },
    edit(line,unbind) {
      if(!enabled)return
      if(query)return rebuild(true)
      const row=list.querySelector('.line.active')
      if(!row)return
      row.querySelector('.copy').textContent=line.text||'（空台词）'
      if(unbind)row.querySelector('.who svg')?.remove()
    },
    focus(){input.focus();input.select()},
    clear(){query='';input.value=''},
    showAll(){if(query)setSearch('')},
  }
}
