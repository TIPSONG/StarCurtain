import { voicePlan, bindRecording } from './public/dubbing.mjs'
import { emotions } from './public/shared.mjs'

// Run against a saved revision, persisting each success. A user can safely stop
// and submit the latest revision again without replacing existing recordings.
export function dub(input, { readProject, saveProject, voices, runJob, prepareExport }) {
  const { id, revision, sceneId, confirm, exportMp4=false, height=720, fps=24 } = input
  if (typeof exportMp4 !== 'boolean') throw new Error('导出选项无效')
  if (exportMp4 && sceneId !== undefined) throw new Error('配音后导出仅支持整个工程')
  const project = readProject(id)
  if (!revision || revision !== project.revision) throw new Error('工程已更新，请重新读取后再配音')
  const output = exportMp4 ? { format:'mp4', height, fps } : null
  if (exportMp4) prepareExport({ project, ...output })
  const { lines, total, skipped } = voicePlan(project, sceneId)
  if (confirm !== true) return { preview: true, lines, total, skipped, ...(exportMp4 && { exportMp4, height, fps }) }
  if (!total && !exportMp4) throw new Error('没有待配音的台词，请检查范围和音色')
  const byId = new Map(project.scenes.flatMap(scene => scene.lines.map(l => [l.id, l])))
  const state = { projectId: id, revision, sceneId, total, skipped, completed: 0, errors: [],
    phase:'dubbing', exportMp4, ...output }
  return runJob('dub', state, async (job, signal) => {
    if (total) {
      const available = new Set((await voices(undefined, signal)).map(v => v.id))
      const missing = lines.find(line => !available.has(line.profile_id))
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
      const clip = await voices({ profile_id, emotion: emotions[line.emotion], text: line.text.trim() }, signal)
      signal.throwIfAborted()
      bindRecording(line, clip)
      // saveProject rechecks the revision after the asynchronous request.
      const saved = saveProject(project)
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
