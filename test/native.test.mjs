import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

const home = resolve(process.env.ANIMAVN_HOME || join(import.meta.dirname, '../..'))
const python = join(home, 'python', 'python.exe')
const installed = existsSync(python) && existsSync(join(home, 'AnimaBackend/app/bundle/collect.py'))

test('AnimaVN 重导入角色包并按序核对 JSONL、表情、空镜和场景', {
  skip: !installed && '需要 AnimaVN 安装目录，可设置 ANIMAVN_HOME',
}, () => {
  execFileSync(python, ['-B', '-X', 'utf8', join(import.meta.dirname, 'native_verify.py')], {
    env: { ...process.env, ANIMAVN_HOME: home }, timeout: 60000,
  })
})
