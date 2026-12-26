// Intercept model calls in the isolated browser test. No external traffic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
process.env.STUDIO_AI_URL = 'http://127.0.0.1:1234/v1/chat/completions'
process.env.STUDIO_AI_MODEL = 'studio-test'
delete process.env.STUDIO_AI_KEY
globalThis.fetch = async (url, {body}) => {
  assert.equal(url, process.env.STUDIO_AI_URL)
  const {messages} = JSON.parse(body)
  const context = JSON.parse(messages[1].content)
  const cue = {emotion:'shy',motion:'lean',shot:'close',reaction:'',pause:.75,direction:'藏住手里的票。'}
  const reply = content => Response.json({choices:[{message:{content:JSON.stringify(content)}}]})
  if (context.mode==='review') {
    const target = context.scenes.flatMap(s=>s.lines).find(l=>!l.locked && l.speaker!=='旁白')
    if (!target) return reply({notes:[]})
    return reply({notes:[{lineId:target.id,issue:'听者反应过早。',suggestion:'等到下一句再露出笑容。'}]})
  }
  assert.deepEqual(context.memories,['【告知对象：小满】小满把车票藏在帽子里。'])
  if (!context.current) return reply({title:'口袋', scenes:[{title:'站台',beat:'找车票'},{title:'检票口',beat:'取下帽子'}]})
  if (context.current === 2 && existsSync('retry')) return new Response('', {status:503})
  return reply({lines:[
    {...cue, speaker:'你', text:context.current===1?'小满，车票呢？':'你头上露出来的是什么？'},
    {...cue, speaker:'小满', text:context.current===1?'你猜。':'两张票。'},
  ]})
}
