import { voicePlan, bindRecording } from './public/dubbing.mjs'
import { emotions } from './public/shared.mjs'

// Run against a saved revision, persisting each success. A user can safely stop
// and submit the latest revision again without replacing existing recordings.
export function dub(input, { readProject, saveProject, voices, runJob }) {
  const { id, revision, sceneId, confirm } = input
  const project = readProject(id)
  if (!revision || revision !== project.revision) throw new Error('工程已更新，请重新读取后再配音')
  const { lines, total, skipped } = voicePlan(project, sceneId)
  if (confirm !== true) return { preview: true, lines, total, skipped }
  if (!total) throw new Error('没有待配音的台词，请检查范围和音色')
  const byId = new Map(project.scenes.flatMap(scene => scene.lines.map(l => [l.id, l])))
  const state = { projectId: id, revision, sceneId, total, skipped, completed: 0, errors: [] }
  return runJob('dub', state, async (job, signal) => {
    const available = new Set((await voices(undefined, signal)).map(v => v.id))
    const missing = lines.find(line => !available.has(line.profile_id))
    if (missing) {
      job.activeLineId = missing.lineId
      throw new Error('所选音色已不可用，请重新分配音色')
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
      job.progress = job.completed / total
    }
    delete job.activeLineId
  })
}
