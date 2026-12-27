import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorStep } from '../author.mjs'
import { parseScript } from '../public/director.mjs'

function story(length) {
  const script = Array.from({length},(_,i)=>['小满','你','林宁'][i%3]+'：站台第'+(i+1)+'句。')
  const project = {id:'draft',revision:'r1',title:'车站',...parseScript('# 站台\n'+script.join('\n'))}
  for (const actor of project.actors) actor.sprites = {neutral:'private.png'}
  return project
}
const base = {id:'draft',revision:'r1',sceneId:'scene-1',mode:'direct'}
const cue = {emotion:'thinking',motion:'none',shot:'medium',reaction:'',pause:.4,direction:'多停半拍。'}
const context = step=>JSON.parse(step.messages[1].content)

test('a short selected scene still sends every line in its original format',()=>{
  const project = story(20)
  const step = authorStep(project,{...base,lineIds:['line-20']})
  const data = context(step)
  assert.equal(step.label,'选句导演 · 站台')
  assert.equal(data.lines.length,20)
  assert.ok(data.lines.every(line=>!Object.hasOwn(line,'position')))
  assert.equal(data.totalLines,undefined)
  assert.deepEqual(data.outputIds,['line-20'])
})

test('a long selection merges nearby windows and carries only included memories and stage IDs',()=>{
  const project = story(5000)
  const source = project.scenes[0].lines
  source[0].locked = true
  source[9].text = '阁楼的密码。'
  source[4999].text = '月票便利店。'
  project.memories = ['月票购买于周一。','阁楼码藏在画框里。']
  const lineIds = ['line-5000','line-5','line-2']
  const selected = {...base,lineIds}
  const step = authorStep(project,{...selected,useMemories:true})
  const data = context(step)
  assert.match(step.label,/节选 12\/5000 句/)
  assert.match(step.messages[0].content,/position/)
  assert.equal(data.totalLines,5000)
  assert.deepEqual(data.lines.map(l=>l.position),[1,2,3,4,5,6,7,8,4997,4998,4999,5000])
  assert.deepEqual(data.outputIds,['line-2','line-5','line-5000'])
  assert.deepEqual(data.lines.filter(l=>!l.contextOnly).map(l=>l.id),data.outputIds)
  assert.equal(data.lines[0].locked,true)
  assert.deepEqual(data.memories,[project.memories[0]])
  assert.deepEqual(context(authorStep(project,selected)).memories,[])
  assert.deepEqual(Object.keys(data.stage.onStage),data.lines.filter(l=>!l.locked).map(l=>l.id))
  assert.doesNotMatch(step.messages[1].content,/private.png|阁楼/)
  const replies = [{lines:lineIds.map(id=>({...cue,id}))}]
  const result = authorStep(project,{...selected,replies,acceptLineIds:['line-5']})
  assert.equal(result.project.scenes[0].lines[4].direction,cue.direction)
  for (const i of [0,1,9,4999]) assert.deepEqual(result.project.scenes[0].lines[i],source[i])
  replies[0].lines[0].id = 'line-4999'
  assert.throws(()=>authorStep(project,{...selected,replies}),/范围外/)
})

test('context pressure reduces neighbours, never selected text or IDs, and fails closed if even those do not fit',()=>{
  const project = story(500)
  const lines = project.scenes[0].lines
  for (const line of lines) line.text = '等'.repeat(495)+'。'
  const lineIds = lines.filter((_,i)=>i%8===3).map(l=>l.id)
  const step = authorStep(project,{...base,lineIds})
  const data = context(step)
  assert.ok(step.messages[1].content.length<=48000)
  assert.deepEqual(data.lines.map(l=>l.id),lineIds)
  assert.ok(data.lines.every(l=>l.text===lines[0].text && !l.contextOnly))
  assert.throws(()=>authorStep(project,{...base,lineIds:lines.slice(0,150).map(l=>l.id)}),/减少勾选句数/)
  assert.throws(()=>authorStep(project,base),/上下文过长/)
  assert.throws(()=>authorStep(project,{...base,mode:'directAll'}),/上下文过长/)
  assert.throws(()=>authorStep(project,{...base,mode:'review'}),/上下文过长/)
})
