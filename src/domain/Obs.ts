import { UiSchema } from "@effect/ui"
import { Data, Schema } from "effect"

export const STREAM_MIC_INPUT = "Stream Mic"
export const DESKTOP_AUDIO_INPUT = "Desktop Audio"

export const ObsScene = Schema.Struct({
  sceneName: Schema.String
})
export type ObsScene = typeof ObsScene.Type

export const ObsSnapshot = Schema.Struct({
  scenes: Schema.Array(ObsScene),
  currentScene: Schema.String,
  micMuted: Schema.Boolean,
  desktopMuted: Schema.Boolean,
  streaming: Schema.Boolean,
  streamSeconds: Schema.Number
})
export type ObsSnapshot = typeof ObsSnapshot.Type

export const ObsEvent = UiSchema.TaggedEnum({
  Connected: {},
  Disconnected: {},
  Synced: { snapshot: ObsSnapshot },
  ProgramSceneChanged: { sceneName: Schema.String },
  InputMuteChanged: { inputName: Schema.String, muted: Schema.Boolean },
  StreamStateChanged: { active: Schema.Boolean }
})
export type ObsEvent = typeof ObsEvent.Type

export class ObsCommandError extends Data.TaggedError("ObsCommandError")<{
  readonly reason: string
}> {}

export interface SceneMeta {
  readonly icon: string
  readonly title: string
  readonly subtitle: string
  readonly isAway: boolean
}

export const isAwayScene = (sceneName: string): boolean => {
  const lower = sceneName.toLowerCase()
  return lower.includes("step away") || lower.includes("muted") || lower.includes("brb")
}

export const describeScene = (sceneName: string): SceneMeta => {
  const lower = sceneName.toLowerCase()
  const title = sceneName.replace(/^\d+\s*-\s*/, "")
  if (lower.includes("camera only")) {
    return { icon: "🎥", title, subtitle: "Safe fullscreen camera", isAway: false }
  }
  if (lower.includes("brave")) {
    return { icon: "🦁", title, subtitle: "Stream browser + corner cam", isAway: false }
  }
  if (lower.includes("t3 code") || lower.includes("code")) {
    return { icon: "💻", title, subtitle: "Code editor + corner cam", isAway: false }
  }
  if (lower.includes("terminal") || lower.includes("ghostty")) {
    return { icon: "⌨️", title, subtitle: "Ghostty + corner cam", isAway: false }
  }
  if (isAwayScene(sceneName)) {
    return { icon: "☕", title, subtitle: "Paused card · Mic disconnected", isAway: true }
  }
  return { icon: "🎬", title, subtitle: "OBS Scene", isAway: false }
}

export const formatStreamClock = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return [hours, mins, secs].map((n) => String(n).padStart(2, "0")).join(":")
}
