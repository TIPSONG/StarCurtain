// Render only one page. The caller owns the selection across pages and filters.
export function pager(host, size, render) {
  const bar = document.createElement('div')
  bar.className = 'author-pager'
  bar.innerHTML = '<small aria-live="polite"></small><button type="button" aria-label="上一页">‹</button>'+
    '<select aria-label="跳到第几页"></select><button type="button" aria-label="下一页">›</button>'
  host.before(bar)
  const [label,prev,select,next] = bar.children
  let page = 0, count = 0
  function go(index, reset=true) {
    const pages = Math.ceil(count / size)
    page = Math.max(0, Math.min(index, pages - 1))
    const start = page * size
    bar.hidden = pages <= 1
    if (pages > 1) {
      label.textContent = (start+1)+'–'+Math.min(start+size,count)+' / '+count
      if (select.length !== pages) select.innerHTML = Array.from({length:pages},(_,i)=>
        '<option value="'+i+'">'+(i+1)+' / '+pages+' 页</option>').join('')
      select.value = page
      prev.disabled = page===0
      next.disabled = page===pages-1
    }
    render(start,start+size)
    if (reset) host.scrollTop = 0
  }
  prev.onclick = ()=>go(page-1)
  next.onclick = ()=>go(page+1)
  select.onchange = ()=>go(+select.value)
  return {
    get page(){ return page },
    show(length, index=0, reset=true){ count=length; go(index,reset) },
  }
}

const normalize = text=>text.normalize('NFKC').trim().toLowerCase()
const pageSize = 50

export function lineBrowser({host,entries,row,selected,eligible,all,clear,onChange,initial}) {
  const pick = host.classList.contains('pick-lines')
  const tools = document.createElement('div')
  tools.className = 'author-filters'
  const verb = pick ? '选' : '采纳'
  tools.innerHTML = '<input type="search" placeholder="搜索台词、角色或场次" aria-label="搜索台词、角色或场次" title="输入 #12 查找第 12 句">'+
    (selected ? '<select aria-label="筛选台词"><option value="">全部台词</option>'+
      '<option value="eligible">'+(pick?'可排句':'可采纳')+'</option>'+
      '<option value="selected">已'+verb+'</option><option value="other">未'+verb+'</option></select>' : '')+
    '<small aria-live="polite" hidden></small>'
  host.before(tools)
  const search = tools.querySelector('input')
  const filter = tools.querySelector('select')
  const counter = tools.querySelector('small')
  const allText = all?.textContent
  let matches = entries, index
  const pages = pager(host, pageSize, (start, end)=>{
    host.innerHTML = matches.slice(start,end).map((entry,i)=>
      row(entry, !i || entry.scene!==matches[start+i-1].scene)).join('') ||
      '<p class="author-empty">没有符合条件的台词，请修改搜索或筛选条件。</p>'
  })
  function refresh(page=0, reset=true) {
    const q = normalize(search.value)
    const byNumber = /^#\d+$/.test(q)
    const mode = filter?.value
    if (q && !byNumber) index ??= entries.map(e=>
      normalize([e.line.text,e.actor?.name||'旁白',e.scene.title].join('\n')))
    const filtered = !!(q || mode)
    matches = !filtered ? entries : entries.filter(({line,lineIndex},i)=>{
      if (mode && !eligible.has(line.id)) return false
      if (mode==='selected' && !selected.has(line.id)) return false
      if (mode==='other' && selected.has(line.id)) return false
      return !q || (byNumber ? lineIndex+1===Number(q.slice(1)) : index[i].includes(q))
    })
    counter.hidden = !filtered || matches.length>pageSize
    counter.textContent = '匹配 '+matches.length+' 句'
    if (selected) {
      all.textContent = filtered ? '全选匹配' : allText
      clear.textContent = filtered ? '清空匹配' : '清空'
      all.disabled = clear.disabled = !matches.some(e=>eligible.has(e.line.id))
    }
    pages.show(matches.length,page,reset)
  }
  search.oninput = ()=>refresh()
  search.onkeydown = e=>{
    if (e.isComposing) return
    if (e.key==='Enter') e.preventDefault()
    if (e.key==='Escape' && search.value) {
      e.preventDefault()
      search.value=''
      refresh()
    }
  }
  if (selected) {
    filter.onchange = ()=>refresh()
    const set = (id,value)=>value ? selected.add(id) : selected.delete(id)
    const dynamic = ()=>['selected','other'].includes(filter.value)
    host.onchange = e=>{
      const box = e.target
      if (!eligible.has(box.value)) return
      set(box.value,box.checked)
      if (dynamic()) {
        const at = [...host.querySelectorAll('input')].indexOf(box)
        refresh(pages.page,false)
        const boxes = host.querySelectorAll('input')
        const target = boxes[at] || boxes[boxes.length-1] || filter
        target.focus({preventScroll:true})
      }
      onChange()
    }
    function toggle(value) {
      for (const {line} of matches) if (eligible.has(line.id)) set(line.id,value)
      if (dynamic()) refresh(pages.page)
      else for (const box of host.querySelectorAll('input:not(:disabled)')) box.checked=value
      onChange()
    }
    all.onclick = ()=>toggle(true)
    clear.onclick = ()=>toggle(false)
  }
  function locate(id) {
    let at = matches.findIndex(e=>e.line.id===id)
    if (at<0) {
      at = entries.findIndex(e=>e.line.id===id)
      if (at<0) return
      search.value=''
      if (filter) filter.value=''
      refresh(Math.floor(at/pageSize))
    } else if (pages.page!==Math.floor(at/pageSize)) {
      pages.show(matches.length,Math.floor(at/pageSize))
    }
    const target = host.querySelectorAll(pick?'input':'article')[at%pageSize]
    target.focus({preventScroll:true})
    target.scrollIntoView({block:'nearest'})
  }
  const at = initial ? entries.findIndex(e=>e.line.id===initial) : 0
  refresh(Math.floor(at/pageSize))
  return locate
}
