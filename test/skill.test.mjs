import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { authorStep } from '../author.mjs'
import { parseScript } from '../public/director.mjs'
import { prepareStage } from '../public/stage.mjs'

const direct = { mode:'directAll', revision:'r1' }
const context = step => JSON.parse(step.messages[1].content)
const project = script => ({ ...parseScript(script), revision:'r1' })

test('the director skill example replays against the actual author and stage without touching the locked line', async () => {
  const path = new URL('../plugins/starcurtain/skills/story-director/SKILL.md', import.meta.url)
  const skill = await readFile(path,'utf8')
  const [,link] = skill.match(/\]\((references\/[^)]+\.md)\)/)
  const guide = await readFile(new URL(link,path),'utf8')
  const script = guide.split('```text')[1].split('```')[0]
  const reply = JSON.parse(guide.split('```json')[1].split('```')[0])
  const source = project(script)
  source.scenes[0].lines[1].locked = true
  source.actors[0].sprites = { neutral:'calm.png', thinking:'searching.png', shy:'shy.png' }
  source.actors[1].sprites = { neutral:'you.png', happy:'smile.png' }
  const before = structuredClone(source)
  const step = authorStep(source,direct)
  assert.equal(step.sceneId,reply.sceneId)
  assert.deepEqual(context(step).outputIds,reply.lines.map(line => line.id))
  const locked = context(step).lines[1]
  assert.equal(locked.locked,true)
  assert.equal(locked.text,'别动。')
  assert.equal(locked.id,source.scenes[0].lines[1].id)
  assert.ok(!context(step).outputIds.includes(locked.id))
  assert.deepEqual(context(step).stage.portraits,[
    { name:'阿澄', expressions:['neutral','shy','thinking'] },
    { name:'你', expressions:['neutral','happy'] },
  ])
  const preview = authorStep(source,{ ...direct, replies:[reply] }).project
  assert.deepEqual(source,before)
  assert.deepEqual(preview.scenes[0].lines[1],source.scenes[0].lines[1])
  const entries = prepareStage(preview).entries
  assert.deepEqual(entries.map(e => e.line.text),before.scenes[0].lines.map(l => l.text))
  const setup = entries[3], payoff = entries[4]
  assert.equal(setup.line.shot,'medium')
  assert.equal(setup.portraits.find(p => !p.active).file,'searching.png')
  assert.equal(setup.line.pause,0.65)
  assert.equal(payoff.start,setup.end)
  assert.equal(payoff.line.shot,'close')
  assert.equal(payoff.portraits.find(p => p.active).file,'calm.png')
})

test('multi-speaker prompts match the visible pairs before close-ups and omit asset names and absent actors', () => {
  const source = project('# 月台\n旁白：开始检票。\n安：你先走？\n你：我等小程。\n广播员：请注意。\n小程：我来了。\n安：快走吧。\n# 车内\n乘务员：欢迎。')
  for (const actor of source.actors) {
    actor.sprites = actor.name === '广播员' ? {} : { neutral:actor.id+'.png', happy:'' }
  }
  const step = authorStep(source,direct)
  const stage = context(step).stage
  assert.deepEqual(stage.portraits.map(p => p.name),['安','你','小程'])
  assert.doesNotMatch(JSON.stringify(step),/\.png/)
  assert.deepEqual(stage.onStage['line-5'],['你','小程'])
  assert.deepEqual(stage.onStage['line-6'],['安','小程'])
  const entries = prepareStage(source).entries.filter(e => e.sceneIndex === 0)
  for (const {line,portraits} of entries)
    assert.deepEqual(stage.onStage[line.id],portraits.map(p => p.actor.name))

  source.scenes[0].lines[1].locked = true
  const partial = context(authorStep(source,direct))
  assert.deepEqual(partial.outputIds,['line-1','line-3','line-4','line-5','line-6'])
  assert.equal(Object.hasOwn(partial.stage.onStage,'line-2'),false)
  assert.deepEqual(partial.stage.onStage['line-3'],['安','你'])

  for (const actor of source.actors) actor.sprites = {}
  assert.deepEqual(context(authorStep(source,direct)).stage,{portraits:[]})
})

test('optional stage details never prevent an otherwise valid long scene from being directed', () => {
  const source = project('# 车厢\n你：到了吗？\n阿澄：下一站。\n小程：先别动。')
  for (const actor of source.actors) actor.sprites = {neutral:'calm.png'}
  const lines = source.scenes[0].lines
  lines[1].locked = true
  for (let i=0;i<23;i++) lines.push({...lines[i%3],id:'extra-'+i,text:'字'.repeat(1950)})
  const {stage,outputIds,...data} = context(authorStep(source,direct))
  assert.ok(stage.onStage)
  assert.ok(outputIds.length)
  const idea = '长'.repeat(47999-JSON.stringify(data).length)
  assert.ok(idea.length <= 2000)
  const step = authorStep(source,{...direct,idea})
  assert.deepEqual(context(step),{...data,idea})
  assert.throws(()=>authorStep(source,{...direct,idea:idea+'长长'}),/上下文过长/)
})
