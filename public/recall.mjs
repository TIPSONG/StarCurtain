// Eidolon-SC data.json, formats 1–5. Only the memories category is portable here.
// https://github.com/Sallyn0225/eidolon-sc/blob/4f43b059e9ebd12560f4ec9475b768ff7d9496d1/docs/data-package-format.md
const singleLine = value => typeof value === 'string'
  ? value.replace(/[\p{Cc}\s]+/gu, ' ').trim() : ''

export function importEidolon(input) {
  if (!Array.isArray(input?.memories)) {
    throw new Error('请从 Eidolon-SC 导出「记忆」，解压后选择 data.json')
  }
  const seen = new Set(), memories = [], warnings = []
  let invalid = 0, replaced = 0, duplicates = 0
  for (const item of input.memories) {
    if (item?.superseded_by != null) {
      replaced++
      continue
    }
    const source = (singleLine(item?.source_character_name) || singleLine(item?.source_character_id))
      .replace(/[【】]/g, '').trim()
    const text = singleLine(item?.text)
    if (!source || !text || [...source].length > 100 || [...text].length > 200) {
      invalid++
      continue
    }
    if (seen.has(text)) {
      duplicates++
      continue
    }
    seen.add(text)
    memories.push(`【告知对象：${source}】${text}`)
  }
  if (invalid) warnings.push(`跳过 ${invalid} 条来源或正文缺失、过长的记忆`)
  if (replaced) warnings.push(`跳过 ${replaced} 条已被更新的旧记忆`)
  if (duplicates) warnings.push(`跳过 ${duplicates} 条重复记忆`)
  if (memories.length > 500) warnings.push('记忆超过 500 条，已保留最近的 500 条')
  if (!input.memories.length) warnings.push('数据包中的记忆为空')
  return { memories: memories.slice(-500), warnings }
}

// Character pairs handle unsegmented Chinese and names. Keep Latin words intact.
const common = new Set('我们 他们 你们 自己 一个 这个 那个 这次 的事 了吗 可以 什么 怎么 觉得 知道 喜欢'.split(' '))
function terms(text) {
  const tokens = new Set()
  const normal = text.normalize('NFKC').toLowerCase().replace(/告知对象|制作人|用户|角色/g, ' ')
  for (const [part, cjk] of normal.matchAll(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)|[\p{Script=Latin}\d]+/gu)) {
    if (!cjk) {
      tokens.add(part)
      continue
    }
    const chars = [...part]
    for (let i = 1; i < chars.length; i++) {
      const pair = chars[i - 1] + chars[i]
      if (!common.has(pair)) tokens.add(pair)
    }
  }
  return tokens
}

export function selectMemories(memories, query, limit = 6) {
  if (!Array.isArray(memories) || typeof query !== 'string' || !Number.isFinite(limit) || limit < 1) return []
  const wanted = terms(query), counts = new Map(), matches = []
  const entries = new Set(memories.map(singleLine).filter(Boolean))
  const keyword = query.trim()
  if (/^\p{Script=Han}$/u.test(keyword) && !'你我他她它的了啊是有'.includes(keyword)) {
    return [...entries].filter(text => text.replace(/^【告知对象：/, '').includes(keyword)).slice(0, limit)
  }
  if (!wanted.size) return []
  for (const text of entries) {
    const hits = [...terms(text)].filter(token => wanted.has(token))
    if (!hits.length) continue
    for (const token of hits) counts.set(token, (counts.get(token) || 0) + 1)
    matches.push({ text, hits })
  }
  // Rare terms carry more weight than names repeated throughout a scene.
  for (const entry of matches) {
    entry.score = entry.hits.reduce((score, token) => score + Math.log1p(entries.size / counts.get(token)), 0)
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit).map(entry => entry.text)
}
