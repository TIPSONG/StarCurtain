import test from 'node:test'
import assert from 'node:assert/strict'
import { authorStep } from '../author.mjs'
import { parseScript } from '../public/director.mjs'
import { draftInput, DraftConflict, openDraft } from '../public/drafts.mjs'

const source = {id:'local', revision:'r1', title:'试演', ...parseScript('# 站台\n你：几点了？\n小雨：三点。\n# 车厢\n你：还早。')}
const args = { id:source.id, revision:source.revision, mode:'write', count:1, idea:'错过末班车', standIn:'你', useMemories:true, replies:[] }
const cue = { emotion:'thinking', motion:'none', shot:'medium', reaction:'', pause:.2, direction:'迟疑一下。' }
const outline = {title:'早班车', scenes:[{title:'站台',beat:'问起时间'}]}

function fixture() {
  const items = new Map()
  return {
    items,
    getItem:key=>items.get(key)??null,
    setItem:(key,value)=>items.set(key,value),
    removeItem:key=>items.delete(key),
  }
}

test('a draft replays fenced manual replies without persisting prompts, private memories or apply flags', async () => {
  const storage = fixture()
  const session = openDraft(args.id,storage)
  const lines = [
    { ...cue, speaker:'你', text:'还有车吗？', extra:'private' },
    { ...cue, speaker:'小雨', text:'有，明早的。' },
  ]
  const replies = [
    '```json\n'+JSON.stringify({...outline,messages:['private']})+'\n```',
    {lines, project:{title:'private'}},
  ]
  await session.save({...args, confirm:true, apply:true, key:'private', memories:['private'], replies})
  const saved = openDraft(args.id,storage).initial.input
  assert.doesNotMatch([...storage.items.values()][0],/private|messages|confirm|apply/)
  assert.equal(saved.useMemories,true)
  assert.deepEqual(authorStep(source,saved),authorStep(source,{...args,replies}))
  assert.throws(()=>authorStep({...source,revision:'r2'},saved),/工程已变更/)
  await session.clear()
  assert.equal(openDraft(args.id,storage).initial,null)
})

test('a scene draft excludes the screenplay, a multi-scene draft retains ordered scene IDs', async () => {
  const storage = fixture()
  const session = openDraft(args.id,storage)
  const [first,last] = source.scenes.map(s => ({
    sceneId:s.id, lines:s.lines.map(l=>({...cue,id:l.id,text:'private',speaker:'private'})),
  }))
  const direct = { ...args, mode:'direct', sceneId:first.sceneId, replies:[first] }
  assert.deepEqual(authorStep(source,draftInput(direct)),authorStep(source,direct))
  const full = { ...args, mode:'directAll', replies:[first] }
  await session.save(full)
  const saved = openDraft(args.id,storage).initial.input
  assert.equal(authorStep(source,saved).sceneId,last.sceneId)
  await session.save({...full,replies:[first,last]})
  const completed = openDraft(args.id,storage).initial.input
  assert.deepEqual(completed.replies.map(r=>r.sceneId),[first.sceneId,last.sceneId])
  assert.doesNotMatch(JSON.stringify(completed),/private|几点了/)
  assert.equal(authorStep(source,completed).project.scenes.at(-1).lines[0].direction,cue.direction)
})

test('old tabs cannot overwrite, apply or discard a newer checkpoint, even after recreating it', async () => {
  const storage = fixture()
  const locks = { request:async(key,fn)=>{ assert.equal(key,'star-author-draft:local'); return fn() } }
  const start = () => openDraft(args.id,storage,locks)
  const first = start(), stale = start()
  await first.save(args)
  await assert.rejects(stale.save(args),DraftConflict)
  const concurrent = start()
  await first.clear()
  await first.save(args)
  assert.throws(()=>concurrent.check(),DraftConflict)
  await assert.rejects(concurrent.clear(),DraftConflict)
  const second = openDraft('different',storage)
  await second.save({...args,id:'different'})
  await second.clear()
  assert.deepEqual(start().initial.input,args)
})

test('corrupt snapshots are discardable and a quota failure leaves the old version intact', async () => {
  const storage = fixture()
  storage.setItem('star-author-draft:local','invalid')
  const session = openDraft(args.id,storage)
  assert.equal(session.initial.broken,true)
  await session.clear()
  await session.save(args)
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  await assert.rejects(session.save({...args,replies:[outline]}),/Quota/)
  assert.deepEqual(openDraft(args.id,storage).initial.input,args)
  await session.clear()
  assert.equal(storage.items.size,0)
})

test('a competing tab cannot queue a duplicate request against the same saved step', async () => {
  const storage = fixture()
  let active = false
  const locks = {
    async request(name,options,run) {
      if (typeof options==='function') return options()
      assert.equal(options.ifAvailable,true)
      assert.match(name,/:run$/)
      if (active) return run(null)
      active = true
      try { return await run({name}) }
      finally { active = false }
    },
  }
  const first = openDraft(args.id,storage,locks)
  await first.save(args)
  const other = openDraft(args.id,storage,locks)
  await first.run(async () => {
    await assert.rejects(other.run(()=>assert.fail('duplicate request')),DraftConflict)
    await first.save({...args,replies:[outline]})
  })
  await assert.rejects(other.run(()=>assert.fail('obsolete request')),DraftConflict)
  await first.run(()=>first.clear())
  assert.equal(storage.items.size,0)
})
