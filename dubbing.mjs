import { statSync } from 'node:fs'
import { join } from 'node:path'
import { mediaDir, validName } from './project.mjs'
import { assignVoices, voicePlan, bindRecording } from './public/dubbing.mjs'
import { emotions } from './public/shared.mjs'

const speech = (line, profile_id) => ({ profile_id, emotion: emotions[line.emotion], text: line.text.trim() })

// A synthesized file may arrive just after the project was edited elsewhere.
// Keep a short, bounded recovery index. No audio is overwritten or deleted.
const recoveries = new WeakMap()
const recoveryKey = (id,line,profile) =>
  JSON.stringify([id,line.id,line.speaker,line.text,line.emotion,profile])
function onDisk(name) {
  try { return validName(name) && statSync(join(mediaDir,name),{throwIfNoEntry:false})?.isFile() }
  catch { return false }
}
function recoveryIndex(store, hasRecording) {
  if (!recoveries.has(store)) recoveries.set(store,new Map())
  const clips = recoveries.get(store)
  for (const [key,entry] of clips) {
    if (entry.until <= Date.now() || !hasRecording(entry.clip.name)) clips.delete(key)
  }
  return clips
}

function selectedVoices(project, assignments) {
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) throw new Error('音色分配无效')
  const ids = new Set(['',...project.actors.map(a => a.id)])
  const entries = Object.entries(assignments)
  if (entries.some(([key,value]) => !ids.has(key) || typeof value !== 'string' || value.length > 128))
    throw new Error('音色分配无效')
  return assignVoices(project,new Map(entries))
}

// Query only the local explanatory endpoint. Group exact repeats and limit
// concurrency as well as elapsed time so a large scene can return a partial plan.
async function checkVoices(plan, byId, reusable, {voices,explainVoice,signal}) {
  const budget = AbortSignal.timeout(12000)
  const stop = signal ? AbortSignal.any([signal,budget]) : budget
  const groups = new Map()
  for (const row of plan.lines) {
    if (reusable.has(row.lineId)) { row.status = 'reusable'; continue }
    const input = speech(byId.get(row.lineId),row.profile_id)
    const key = JSON.stringify(input)
    if (!groups.has(key)) groups.set(key,{input,rows:[]})
    groups.get(key).rows.push(row)
  }
  let profiles
  if (groups.size) {
    try { profiles = new Set((await voices(undefined,stop)).map(v => v.id)) }
    catch { signal?.throwIfAborted() }
  }
  const queue = groups.values()
  async function worker() {
    for (const {input,rows} of queue) {
      if (!profiles || stop.aborted) return
      let info = {status:'unavailable'}
      if (profiles.has(input.profile_id)) {
        try { info = await explainVoice(input,stop) }
        catch { info = {status:'unknown'} }
      }
      if (stop.aborted) return
      for (const [i,row] of rows.entries()) {
        row.status = i && info.status === 'generate' ? 'repeat' : info.status
        if (info.emotion !== undefined) row.emotion = info.emotion
        if (info.fallback !== undefined) row.fallback = info.fallback
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(groups.size,3)},worker))
  signal?.throwIfAborted()
  const summary = {cached:0, generate:0, repeat:0, reusable:0, fallback:0, unavailable:0, unknown:0}
  for (const row of plan.lines) {
    row.status ??= 'unknown'
    summary[row.status]++
    if (row.fallback) summary.fallback++
  }
  return {...plan, preflight:summary}
}

// Run against a saved revision, persisting each success. A user can safely stop
// and submit the latest revision again without replacing existing recordings.
export function dub(input, services) {
  const { readProject, saveProject, voices, runJob, prepareExport, hasRecording=onDisk } = services
  const { id, revision, sceneId, confirm, preflight=false, assignments, exportMp4=false, height=720, fps=24 } = input
  if (typeof preflight !== 'boolean' || (preflight && confirm === true)) throw new Error('预检和合成请分开执行')
  if (!preflight && assignments !== undefined) throw new Error('临时音色仅供预检，合成前请先保存')
  if (typeof exportMp4 !== 'boolean') throw new Error('导出选项无效')
  if (exportMp4 && sceneId !== undefined) throw new Error('配音后导出仅支持整个工程')
  const source = readProject(id)
  const project = assignments === undefined ? source : selectedVoices(source,assignments)
  if (!revision || revision !== project.revision) throw new Error('工程已更新，请重新读取后再配音')
  const output = exportMp4 ? { format:'mp4', height, fps } : null
  if (exportMp4) prepareExport({ project, ...output })
  const { lines, total, skipped } = voicePlan(project, sceneId)
  const plan = { preview: true, lines, total, skipped, ...(exportMp4 && { exportMp4, height, fps }) }
  if (!preflight && confirm !== true) return plan
  if (!preflight && !total && !exportMp4) throw new Error('没有待配音的台词，请检查范围和音色')
  const byId = new Map(project.scenes.flatMap(scene => scene.lines.map(l => [l.id, l])))
  const pending = recoveryIndex(readProject,hasRecording)
  const reusable = new Map()
  for (const {lineId,profile_id} of lines) {
    const entry = pending.get(recoveryKey(id,byId.get(lineId),profile_id))
    if (entry) reusable.set(lineId,entry)
  }
  if (preflight) return checkVoices(plan,byId,reusable,services).then(result => {
    if (readProject(id).revision !== revision) throw new Error('预检期间工程已更新，请重新打开配音面板')
    return result
  })
  const state = { projectId: id, revision, sceneId, total, skipped, completed: 0, reused:0, errors: [],
    phase:'dubbing', exportMp4, ...output }
  return runJob('dub', state, async (job, signal) => {
    if (exportMp4 && services.checkMovieDependencies) {
      job.phase = 'checking'
      const report = await services.checkMovieDependencies({signal})
      signal.throwIfAborted()
      if (!report.ready) throw new Error('视频导出环境未就绪，尚未配音。'+report.issues.join(' '))
      if (readProject(id).revision !== revision) throw new Error('检查期间工程已更新，请重新打开配音面板')
      job.phase = 'dubbing'
    }
    if (total > reusable.size) {
      const available = new Set((await voices(undefined, signal)).map(v => v.id))
      const missing = lines.find(line => !reusable.has(line.lineId) && !available.has(line.profile_id))
      if (missing) {
        job.activeLineId = missing.lineId
        throw new Error('所选音色已不可用，请重新分配音色')
      }
    }
    for (const { lineId, profile_id } of lines) {
      signal.throwIfAborted()
      job.activeLineId = lineId
      if (readProject(id).revision !== job.revision) throw new Error('工程已在别处更改，已停止配音')
      const line = byId.get(lineId)
      const key = recoveryKey(id,line,profile_id)
      const recovered = reusable.get(lineId)
      if (recovered && (pending.get(key) !== recovered || recovered.until <= Date.now() ||
                        !hasRecording(recovered.clip.name)))
        throw new Error('临时录音已失效，请重新预检后再配音')
      const clip = recovered?.clip || await voices(speech(line,profile_id), signal)
      signal.throwIfAborted()
      bindRecording(line, clip)
      // saveProject rechecks the revision after the asynchronous request.
      let saved
      try { saved = saveProject(project) }
      catch (error) {
        if (!recovered) {
          if (!pending.has(key) && pending.size >= 32) pending.delete(pending.keys().next().value)
          pending.set(key,{clip,until:Date.now()+30*60*1000})
        }
        job.recoverable = true
        throw error
      }
      pending.delete(key)
      if (recovered) job.reused++
      project.revision = job.revision = saved.revision
      job.completed++
      job.progress = job.completed / total * (exportMp4 ? .5 : 1)
    }
    delete job.activeLineId
    if (exportMp4) {
      signal.throwIfAborted()
      job.phase = 'rendering'
      // Only render our own checkpoint, never an intervening editor revision.
      const latest = readProject(id)
      if (latest.revision !== job.revision) throw new Error('工程已在别处更改，已停止导出')
      const render = prepareExport({ project:latest, ...output })
      await render(job, signal)
    }
  })
}
