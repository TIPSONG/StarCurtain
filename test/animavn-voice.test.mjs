import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import test from 'node:test'

const home=resolve(process.env.ANIMAVN_HOME||join(import.meta.dirname,'../..'))
const python=join(home,'python','python.exe')
const installed=existsSync(python)&&existsSync(join(home,'AnimaBackend/app/api/tts.py'))

test('AnimaVN 音色列表、情绪别名、缓存与批量配音落盘', {
  skip:!installed&&'需要 AnimaVN 安装目录，可设置 ANIMAVN_HOME',
},()=>{
  execFileSync(python,['-B','-X','utf8',join(import.meta.dirname,'animavn-voice.py'),process.execPath],{
    env:{...process.env,ANIMAVN_HOME:home},timeout:60000,windowsHide:true
  })
})
