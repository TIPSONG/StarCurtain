// Shared by the editor's preview and the server. No implicit voice matching.
export function assignVoices(project, assignments) {
  const actors = project.actors.map(actor => assignments.has(actor.id)
    ? { ...actor, voiceId: assignments.get(actor.id) } : actor)
  return { ...project, actors, narratorVoiceId: assignments.get('') ?? project.narratorVoiceId }
}

export function voicePlan(project, sceneId) {
  const profiles = new Map(project.actors.map(a => [a.id, a.voiceId]))
  profiles.set('', project.narratorVoiceId)
  const skipped = { recorded: 0, unassigned: 0, invalid: 0 }
  const scenes = sceneId === undefined ? project.scenes : project.scenes.filter(s => s.id === sceneId)
  if (!scenes.length) throw new Error('找不到指定场次')
  const lines = []
  for (const scene of scenes) {
    for (const line of scene.lines) {
      const speaker = line.speaker || ''
      const profile_id = profiles.get(speaker)
      if (line.audio) skipped.recorded++
      else if (!/[\p{L}\p{N}_]/u.test(line.text) || [...line.text.trim()].length > 500) skipped.invalid++
      else if (!profile_id) skipped.unassigned++
      else lines.push({ lineId: line.id, speaker, profile_id })
    }
  }
  return { preview: true, total: lines.length, skipped, lines }
}

export function bindRecording(line, { name, audioDuration }) {
  if (!name || !Number.isFinite(audioDuration) || audioDuration <= 0 || audioDuration > 899)
    throw new Error('音频时长无效或超过 899 秒')
  line.audio = name
  line.audioDuration = Math.ceil(audioDuration * 1000 - 1e-9) / 1000
  // Avoid shortening a deliberately held shot, but never trim a new recording.
  if (!line.locked || line.duration < line.audioDuration)
    line.duration = Math.min(900, Math.max(.1, +(line.audioDuration + (line.pause ?? .35)).toFixed(3)))
}
