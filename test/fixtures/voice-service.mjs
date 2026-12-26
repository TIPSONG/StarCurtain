// Preload only inside the isolated UI test server. No outbound traffic.
import { existsSync, appendFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

globalThis.fetch = async (url, { body, signal }) => {
  const { origin, pathname } = new URL(url)
  assert.equal(origin, 'http://127.0.0.1:3314')
  if (existsSync('offline')) return Response.json({detail:'语音服务暂时离线'}, {status:503})
  if (pathname === '/api/voices') return Response.json([
    {id:'p1',name:'晴空'}, {id:'p2',name:'月影'}, {id:'p3',name:'旁白'}
  ])
  if (pathname === '/api/tts/explain') {
    appendFileSync('explained.log',body+'\n')
    const {profile_id,emotion} = JSON.parse(body)
    const fallback = profile_id==='p2'
    return Response.json({cached:profile_id==='p1',emotion:fallback?'平静':emotion,
      how:fallback?'default':'exact',mode:'ref',request:{path:'private-test-ref.wav'}})
  }
  assert.equal(pathname, '/api/tts/speak')
  appendFileSync('spoken.log',body+'\n')
  await wait(existsSync('slow') ? 1800 : 90, undefined, {signal})
  // 500 ms of silent 8 kHz mono PCM.
  const b = Buffer.alloc(8044)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8,4)
  b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20)
  b.writeUInt16LE(1,22)
  b.writeUInt32LE(8000,24)
  b.writeUInt32LE(16000,28)
  b.writeUInt16LE(2,32)
  b.writeUInt16LE(16,34)
  b.write('data',36)
  b.writeUInt32LE(8000,40)
  return new Response(b, {headers:{'content-type':'audio/wav'}})
}
