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

export type SceneIcon = "camera" | "browser" | "code" | "terminal" | "guest" | "phone" | "away" | "scene"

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
  const has = (...words: ReadonlyArray<string>) => words.some((word) => lower.includes(word))
  const title = sceneName.replace(/^\d+\s*-\s*/, "")
  const scene = (icon: SceneIcon, subtitle: string): SceneMeta => ({ icon, title, subtitle, isAway: false })
  if (isAwayScene(sceneName)) {
    return { icon: "away", title, subtitle: "Paused card · Mic disconnected", isAway: true }
  }
  if (has("terminal", "ghostty")) {
    return scene("terminal", has("brave") ? "Ghostty and Brave side by side" : "Ghostty full screen")
  }
  if (has("code")) {
    return scene("code", has("brave") ? "T3 Code and Brave side by side" : "T3 Code full screen")
  }
  if (has("emulator", "android")) {
    return scene("phone", has("brave") ? "Android emulator and Brave side by side" : "Android emulator full screen")
  }
  if (has("brave")) return scene("browser", "Stream browser full screen")
  if (has("friend", "guest")) return scene("guest", "Both cameras side by side")
  if (has("camera only")) return scene("camera", "Safe fullscreen camera")
  return scene("scene", "OBS Scene")
}

export interface WindowCaptureSource {
  readonly inputName: string
  readonly appName: string
  readonly title?: string
}

export const WINDOW_CAPTURE_SOURCES: ReadonlyArray<WindowCaptureSource> = [
  { inputName: "Brave Stream Browser", appName: "Brave Browser" },
  { inputName: "T3 Code Window", appName: "T3 Code" },
  { inputName: "Ghostty Terminal", appName: "Ghostty" },
  { inputName: "Android Emulator", appName: "qemu-system-aarch64", title: "Android Emulator" }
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
 * null when the bound window is still open or the app has no window. A title
 * narrows an app with several windows, like the emulator and its toolbar.
 */
export const pickReplacementWindow = (
  binding: WindowBinding,
  appName: string,
  title = ""
): number | null => {
  const ownWindows = binding.windows.filter((w) =>
    w.id !== 0 && w.name.startsWith(`[${appName}`) && w.name.includes(title)
  )
  if (ownWindows.some((w) => w.id === binding.boundId)) return null
  return ownWindows[0]?.id ?? null
}

export interface ObsOutput {
  readonly outputName: string
  readonly outputActive: boolean
}

const EXTRA_STREAM_PREFIX = "aitum_multi_output_"

/**
 * Aitum Multistream sends each extra destination (like X) through its own
 * output that keeps running after the main stream stops, so ending the stream
 * stops these too. Recording and the virtual camera are left alone.
 */
export const activeExtraStreams = (outputs: ReadonlyArray<ObsOutput>): ReadonlyArray<string> =>
  outputs.filter((o) => o.outputActive && o.outputName.startsWith(EXTRA_STREAM_PREFIX)).map((o) => o.outputName)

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
