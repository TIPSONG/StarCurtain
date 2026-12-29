// Keep just the current place in this tab; other tabs share the last place
// per project. Neither store contains dialogue or changes the saved revision.
const key='star-position'
function read(storage,id){
  try{
    const value=JSON.parse(id?storage.localStorage.getItem(key+':'+id):storage.sessionStorage.getItem(key))
    if(value&&typeof value.id==='string'&&(!id||value.id===id)&&typeof value.lineId==='string'&&value.lineId&&
       Number.isInteger(value.index)&&value.index>=0&&value.index<5000)return value
  }catch{/* Storage may be unavailable, full or left over from another version. */}
}

export function editingPosition(storage=globalThis){
  let tab=read(storage),last,timer

  function flush(){
    if(!timer)return
    clearTimeout(timer)
    timer=null
    const data=JSON.stringify(last)
    try{storage.sessionStorage.setItem(key,data)}catch{}
    try{storage.localStorage.setItem(key+':'+last.id,data)}catch{}
  }
  function note({id,updated},{line},index){
    if(last?.id===id&&last.lineId===line.id&&last.index===index&&last.updated===updated)return
    last={id,updated,lineId:line.id,index}
    // Moving the playhead can cross hundreds of lines in a single drag.
    clearTimeout(timer)
    timer=setTimeout(flush,250)
  }
  function open(project,position){
    flush()
    const prior=tab?.id===project.id?tab:read(storage,project.id)
    tab=null
    if(Number.isInteger(position))return position
    // Only the stable line ID is authoritative. The saved ordinal could
    // refer to a different line after an external edit.
    if(prior){
      let start=0
      for(const scene of project.scenes){
        const index=scene.lines.findIndex(line=>line.id===prior.lineId)
        if(index!==-1)return start+index
        start+=scene.lines.length
      }
    }
    return 0
  }
  function hints(projects){
    flush()
    const result=new Map()
    for(const p of projects){
      const place=read(storage,p.id)
      if(place&&place.updated===p.updated&&place.index>0&&place.index<p.lines)
        result.set(p.id,'上次 #'+(place.index+1)+' · ')
    }
    return result
  }
  return {initialId:tab?.id,open,note,hints,flush}
}
