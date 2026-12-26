export const emotions={neutral:'平静',happy:'开心',angry:'生气',sad:'难过',surprised:'惊讶',shy:'害羞',thinking:'思考'}
export const motions={none:'静止',nod:'点头',shake:'摇头',bounce:'弹跳',lean:'侧倾'}
export const shots={wide:'全景',medium:'中景',close:'特写'}
export const uid=()=>crypto.randomUUID().slice(0,12)
export const media=name=>'/media/'+encodeURIComponent(name)
export const picture=(actor,mood)=>actor?.sprites?.[mood]||actor?.sprites?.neutral||Object.values(actor?.sprites||{}).find(Boolean)||''
export const speaker=(project,line)=>project.actors.find(a=>a.id===line.speaker)
export function indexAt({entries},time){
  let low=0,high=entries.length-1
  while(low<high){
    const mid=Math.floor((low+high)/2)
    if(time<entries[mid].end)high=mid
    else low=mid+1
  }
  return high
}
export const castIndex=project=>new Map(project.actors.map((actor,index)=>[
  actor.id,{actor,index,visible:!!picture(actor)}
]))
export function sceneCast(project,scene,actors=castIndex(project)){
  // Before two illustrated speakers have spoken, fill the frame from the next
  // available speakers. From then on keep the two most recent distinct ones.
  let first,second
  for(const line of scene.lines){
    const who=actors.get(line.speaker)
    if(!who?.visible||who===first)continue
    if(!first)first=who
    else{second=who;break}
  }
  const result=new Map()
  for(const line of scene.lines){
    const who=actors.get(line.speaker)
    if(who?.visible&&who!==first){
      second=first
      first=who
    }
    // The order of the cast, not the speaking turn, determines left/right.
    const pair=second&&first.index>second.index?[second,first]:[first,second]
    result.set(line,pair.filter(Boolean).map(p=>p.actor))
  }
  return result
}
export function castOf(project,scene,line) {
  return sceneCast(project,scene).get(line)||[]
}
export const speakerCloseUp=({line,portraits})=>line.shot==='close'&&portraits.some(p=>p.active)
export const visibleListeners=entry=>speakerCloseUp(entry)?[]:entry.portraits.filter(p=>!p.active).map(p=>p.actor)
export function timecode(t,precise=true) {
  t=Math.max(0,Math.round(t*100))
  return [Math.floor(t/6000),Math.floor(t/100)%60].map(x=>String(x).padStart(2,'0')).join(':')+(precise?'.'+String(t%100).padStart(2,'0'):'')
}
export function scriptPrompt(project,idea){
  const cast=project.actors.map(a=>a.name+'（'+(a.description||'自由发挥')+'）').join('\n')
  return [
    '为中文视觉小说短片写一段有铺垫、反转和收尾的原创对白。排除百合题材。',
    '用户本人或指代用户的角色（默认用「你」标记）必须与至少一名其他角色直接对话。请写出双方的台词，一方发言，另一方直接回应。仅有第一人称旁白、内心独白、无言出场或单方面喊话均不算。',
    '故事点子：'+idea,'人物：',cast||'按故事自行设定',
    '每场用 # 场景名 起头，每行格式为 角色名（情绪）：台词 或 旁白：内容。情绪限于 '+Object.values(emotions).join('、')+'。每句尽量少于 35 字，只输出剧本纯文本，不加解释和代码框。'
  ].join('\n')
}
export function srt(project,tl){
  const stamp=t=>[Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].map(x=>String(x).padStart(2,'0')).join(':')+','+String(Math.floor(t*1000+0.001)%1000).padStart(3,'0')
  return tl.entries.map(({line,start,end},i)=>[i+1,stamp(start)+' --> '+stamp(end),(speaker(project,line)?.name||'旁白')+'：'+line.text.trim().replace(/\n+/g,' ')].join('\r\n')).join('\r\n\r\n')+'\r\n'
}
