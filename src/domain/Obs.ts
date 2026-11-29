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

export const ObsState = Schema.Struct({
  connected: Schema.Boolean,
  scenes: Schema.Array(ObsScene),
  currentScene: Schema.String,
  micMuted: Schema.Boolean,
  desktopMuted: Schema.Boolean,
  streamStartedAt: Schema.NullOr(Schema.Number)
})
export type ObsState = typeof ObsState.Type

export const offlineObsState: ObsState = {
  connected: false,
  scenes: [],
  currentScene: "",
  micMuted: false,
  desktopMuted: true,
  streamStartedAt: null
}

export const applyObsEvent = (state: ObsState, event: ObsEvent, now: number): ObsState =>
  ObsEvent.match(event, {
    Connected: () => ({ ...state, connected: true }),
    Disconnected: () => offlineObsState,
    Synced: ({ snapshot }) => ({
      connected: true,
      scenes: snapshot.scenes,
      currentScene: snapshot.currentScene,
      micMuted: snapshot.micMuted,
      desktopMuted: snapshot.desktopMuted,
      streamStartedAt: snapshot.streaming ? now - snapshot.streamSeconds * 1000 : null
    }),
    ProgramSceneChanged: ({ sceneName }) => ({ ...state, currentScene: sceneName }),
    InputMuteChanged: ({ inputName, muted }) =>
      inputName === STREAM_MIC_INPUT
        ? { ...state, micMuted: muted }
        : inputName === DESKTOP_AUDIO_INPUT
        ? { ...state, desktopMuted: muted }
        : state,
    StreamStateChanged: ({ active }) => ({
      ...state,
      streamStartedAt: active ? state.streamStartedAt ?? now : null
    })
  })

export const streamSecondsAt = (state: ObsState, now: number): number =>
  state.streamStartedAt === null ? 0 : Math.max(0, Math.floor((now - state.streamStartedAt) / 1000))

export class ObsCommandError extends Data.TaggedError("ObsCommandError")<{
  readonly reason: string
}> {}

export type SceneIcon = "camera" | "browser" | "code" | "terminal" | "guest" | "away" | "scene"

export interface SceneMeta {
  readonly icon: SceneIcon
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
    return { icon: "camera", title, subtitle: "Safe fullscreen camera", isAway: false }
  }
  if (lower.includes("brave")) {
    return { icon: "browser", title, subtitle: "Stream browser + corner cam", isAway: false }
  }
  if (lower.includes("t3 code") || lower.includes("code")) {
    return { icon: "code", title, subtitle: "Code editor + corner cam", isAway: false }
  }
  if (lower.includes("terminal") || lower.includes("ghostty")) {
    return { icon: "terminal", title, subtitle: "Ghostty + corner cam", isAway: false }
  }
  if (lower.includes("friend") || lower.includes("guest")) {
    return { icon: "guest", title, subtitle: "Side by side with a guest", isAway: false }
  }
  if (isAwayScene(sceneName)) {
    return { icon: "away", title, subtitle: "Paused card · Mic disconnected", isAway: true }
  }
  return { icon: "scene", title, subtitle: "OBS Scene", isAway: false }
}

export interface WindowCaptureSource {
  readonly inputName: string
  readonly appName: string
}

export const WINDOW_CAPTURE_SOURCES: ReadonlyArray<WindowCaptureSource> = [
  { inputName: "Brave Stream Browser", appName: "Brave Browser" },
  { inputName: "T3 Code Window", appName: "T3 Code" },
  { inputName: "Ghostty Terminal", appName: "Ghostty" }
]

export interface CaptureWindow {
  readonly name: string
  readonly id: number
}

export interface WindowBinding {
  readonly boundId: number
  readonly windows: ReadonlyArray<CaptureWindow>
}

/**
 * macOS gives a reopened window a new id, which leaves an OBS window capture
 * pointing at nothing and rendering black. Returns the id to rebind to, or
 * null when the bound window is still open or the app has no window.
 */
export const pickReplacementWindow = (
  binding: WindowBinding,
  appName: string
): number | null => {
  const ownWindows = binding.windows.filter((w) => w.id !== 0 && w.name.startsWith(`[${appName}`))
  if (ownWindows.some((w) => w.id === binding.boundId)) return null
  return ownWindows[0]?.id ?? null
}

export const CAMERA_INPUT = "Opal Composer Camera"

export interface CameraDevice {
  readonly name: string
  readonly id: string
  readonly enabled: boolean
}

export interface CameraBinding {
  readonly boundId: string
  readonly boundName: string
  readonly devices: ReadonlyArray<CameraDevice>
}

/**
 * A virtual camera that restarts or updates can come back under a new device
 * id, leaving the old one listed but disabled and the OBS source blank.
 * Returns the id of the live device with the same name, or null when the
 * bound device is still live or no replacement exists.
 */
export const pickReplacementCamera = (binding: CameraBinding): string | null => {
  if (binding.devices.some((d) => d.enabled && d.id === binding.boundId)) return null
  return binding.devices.find((d) => d.enabled && d.id !== "" && d.name === binding.boundName)?.id ?? null
}

export const formatStreamClock = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return [hours, mins, secs].map((n) => String(n).padStart(2, "0")).join(":")
}
