// Replay only the fields accepted by the author. Model responses and locally
// edited JSON may contain extra keys, including instructions to apply or bill.
function pick(source, keys) {
  const result = {}
  for (const key of keys) {
    const value = source[key]
    if (!['string','number'].includes(typeof value)) throw new Error('创作草稿格式不正确')
    result[key] = value
  }
  return result
}

export function draftInput(source) {
  const {mode, replies} = source
  if (!['write','direct','directAll'].includes(mode) || !Array.isArray(replies))
    throw new Error('无法识别创作草稿')
  const input = pick(source,['id','revision','mode','idea','standIn'])
  if (mode==='direct') input.sceneId = pick(source,['sceneId']).sceneId
  for (const field of ['lineIds','acceptLineIds']) {
    if (source[field] === undefined) continue
    const ids = source[field]
    if (mode==='write' || (field==='lineIds' && (mode!=='direct' || !ids?.length)) ||
      !Array.isArray(ids) || ids.length>5000 || new Set(ids).size!==ids.length ||
      !ids.every(id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,126}$/.test(id)))
      throw new Error('草稿选句格式不正确')
    input[field] = [...ids]
  }
  if (mode==='write') input.count = pick(source,['count']).count
  input.useMemories = source.useMemories === true
  input.replies = replies.map((raw,i) => {
    const reply = typeof raw === 'string' ? JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')) : raw
    if (mode==='write' && i===0) return {
      ...pick(reply,['title']), scenes:reply.scenes.map(scene=>pick(scene,['title','beat'])),
    }
    const identity = mode==='write' ? ['speaker','text'] : ['id']
    const fields = [...identity,'emotion','motion','shot','reaction','pause','direction']
    return {
      ...(mode==='directAll' ? pick(reply,['sceneId']) : {}),
      lines:reply.lines.map(line=>pick(line,fields)),
    }
  })
  return input
}

export class DraftConflict extends Error {
  constructor(message='另一个页面已更改草稿。请重新打开 AI 创作查看最新进度。') { super(message) }
}

export function openDraft(id, storage=globalThis.localStorage, locks=globalThis.window?.navigator?.locks) {
  const key = 'star-author-draft:'+id
  let expected = storage.getItem(key)
  let initial = null
  if (expected!==null) {
    try {
      const {input, savedAt} = JSON.parse(expected)
      if (input.id!==id || !Number.isFinite(savedAt)) throw new Error()
      initial = { input:draftInput(input), savedAt }
    } catch { initial = {broken:true} }
  }
  // Recheck the exact prior version inside a short cross-tab write lock.
  // Never hold this lock while the user is reviewing or a model is running.
  function check() {
    if (storage.getItem(key)!==expected) throw new DraftConflict()
  }
  function update(raw) {
    const write = async () => {
      check()
      if (raw===null) storage.removeItem(key)
      else storage.setItem(key,raw)
      expected = raw
    }
    return locks ? locks.request(key,write) : write()
  }
  return {
    initial,
    check,
    // Do not queue a second paid request or a duplicate application if
    // another tab just resumed this same checkpoint.
    async run(action) {
      const execute = async lock => {
        if (!lock) throw new DraftConflict('另一个页面正在处理这份草稿。请等它完成后重新打开 AI 创作。')
        check()
        return action()
      }
      return locks ? locks.request(key+':run',{ifAvailable:true},execute) : execute(true)
    },
    async save(input) {
      if (input.id!==id) throw new Error('草稿与当前工程不符')
      await update(JSON.stringify({ input:draftInput(input), savedAt:Date.now(), token:crypto.randomUUID() }))
    },
    async clear() { await update(null) },
  }
}
