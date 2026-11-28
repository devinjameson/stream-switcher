import { Context, Effect, Layer, PubSub, Stream } from "effect"
import {
  type CaptureWindow,
  DESKTOP_AUDIO_INPUT,
  ObsCommandError,
  ObsEvent,
  type ObsScene,
  STREAM_MIC_INPUT,
  type WindowBinding
} from "../domain/Obs.ts"
import { sha256Base64 } from "../domain/Sha256.ts"

export interface ObsConnectionConfig {
  readonly port: number
  readonly password: string
}

interface PendingRpc {
  readonly resolve: (data: Record<string, unknown>) => void
  readonly reject: (reason: string) => void
}

const parseTimecodeToSeconds = (timecode: unknown): number => {
  if (typeof timecode !== "string") return 0
  const base = timecode.split(".")[0] ?? ""
  const parts = base.split(":").map((part) => Number.parseInt(part, 10))
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0
  return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0)
}

export class ObsClient extends Context.Service<ObsClient, {
  readonly events: Stream.Stream<ObsEvent>
  setScene(sceneName: string): Effect.Effect<void, ObsCommandError>
  toggleInputMute(inputName: string): Effect.Effect<void, ObsCommandError>
  readonly startStream: Effect.Effect<void, ObsCommandError>
  readonly stopStream: Effect.Effect<void, ObsCommandError>
  windowBinding(inputName: string): Effect.Effect<WindowBinding, ObsCommandError>
  bindWindow(inputName: string, windowId: number): Effect.Effect<void, ObsCommandError>
}>()("app/ObsClient") {
  static readonly layerWebSocket = (config: ObsConnectionConfig) =>
    Layer.effect(
      ObsClient,
      Effect.gen(function*() {
        const pubsub = yield* PubSub.dropping<ObsEvent>({ capacity: 128 })

        let ws: WebSocket | null = null
        let reqSeq = 1
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null
        let closed = false
        const pending = new Map<string, PendingRpc>()

        const emit = (event: ObsEvent) => {
          PubSub.publishUnsafe(pubsub, event)
        }

        const rejectAllPending = (reason: string) => {
          for (const entry of pending.values()) {
            entry.reject(reason)
          }
          pending.clear()
        }

        const callRaw = (
          requestType: string,
          requestData: Record<string, unknown> = {}
        ): Promise<Record<string, unknown>> => {
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            return Promise.reject("OBS WebSocket is not connected")
          }
          const requestId = `r${reqSeq++}`
          return new Promise((resolve, reject) => {
            pending.set(requestId, { resolve, reject })
            ws!.send(
              JSON.stringify({
                op: 6,
                d: { requestType, requestId, requestData }
              })
            )
          })
        }

        const syncSnapshot = async () => {
          try {
            const [sceneList, micMute, deskMute, streamStatus] = await Promise.all([
              callRaw("GetSceneList").catch((): Record<string, unknown> => ({})),
              callRaw("GetInputMute", { inputName: STREAM_MIC_INPUT }).catch((): Record<string, unknown> => ({ inputMuted: false })),
              callRaw("GetInputMute", { inputName: DESKTOP_AUDIO_INPUT }).catch((): Record<string, unknown> => ({ inputMuted: true })),
              callRaw("GetStreamStatus").catch((): Record<string, unknown> => ({ outputActive: false, outputTimecode: "00:00:00.000" }))
            ])

            const rawScenes: ReadonlyArray<unknown> = Array.isArray(sceneList.scenes) ? sceneList.scenes : []
            const scenes: Array<ObsScene> = rawScenes
              .filter((s: unknown): s is { sceneName: string } =>
                typeof s === "object" && s !== null && typeof (s as { sceneName?: unknown }).sceneName === "string"
              )
              .map((s) => ({ sceneName: s.sceneName }))
              .reverse()

            const currentScene =
              typeof sceneList.currentProgramSceneName === "string"
                ? sceneList.currentProgramSceneName
                : ""

            emit(
              ObsEvent.Synced({
                snapshot: {
                  scenes,
                  currentScene,
                  micMuted: Boolean(micMute.inputMuted),
                  desktopMuted: Boolean(deskMute.inputMuted),
                  streaming: Boolean(streamStatus.outputActive),
                  streamSeconds: parseTimecodeToSeconds(streamStatus.outputTimecode)
                }
              })
            )
          } catch {
            // Snapshot sync is best-effort; individual events will keep state up to date.
          }
        }

        const scheduleReconnect = () => {
          if (closed || reconnectTimer !== null) return
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null
            connect()
          }, 1800)
        }

        const connect = () => {
          if (closed) return
          try {
            ws = new WebSocket(`ws://127.0.0.1:${config.port}`)
          } catch {
            scheduleReconnect()
            return
          }

          ws.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as { op?: number; d?: Record<string, unknown> }
              const d = msg.d ?? {}

              if (msg.op === 0) {
                const auth = d.authentication as { challenge?: string; salt?: string } | undefined
                let authentication: string | undefined = undefined
                if (auth?.challenge && auth.salt && config.password) {
                  const secret = sha256Base64(config.password + auth.salt)
                  authentication = sha256Base64(secret + auth.challenge)
                }
                ws?.send(
                  JSON.stringify({
                    op: 1,
                    d: { rpcVersion: 1, authentication, eventSubscriptions: 127 }
                  })
                )
              } else if (msg.op === 2) {
                emit(ObsEvent.Connected())
                void syncSnapshot()
              } else if (msg.op === 5) {
                const eventType = String(d.eventType ?? "")
                const eventData = (d.eventData ?? {}) as Record<string, unknown>
                if (eventType === "CurrentProgramSceneChanged" && typeof eventData.sceneName === "string") {
                  emit(ObsEvent.ProgramSceneChanged({ sceneName: eventData.sceneName }))
                } else if (eventType === "SceneListChanged" || eventType === "CurrentSceneCollectionChanged") {
                  void syncSnapshot()
                } else if (
                  eventType === "InputMuteStateChanged" &&
                  typeof eventData.inputName === "string" &&
                  typeof eventData.inputMuted === "boolean"
                ) {
                  emit(
                    ObsEvent.InputMuteChanged({
                      inputName: eventData.inputName,
                      muted: eventData.inputMuted
                    })
                  )
                } else if (eventType === "StreamStateChanged" && typeof eventData.outputActive === "boolean") {
                  emit(ObsEvent.StreamStateChanged({ active: eventData.outputActive }))
                }
              } else if (msg.op === 7) {
                const requestId = String(d.requestId ?? "")
                const entry = pending.get(requestId)
                if (entry) {
                  pending.delete(requestId)
                  const status = d.requestStatus as { result?: boolean; comment?: string; code?: number } | undefined
                  if (status?.result) {
                    entry.resolve((d.responseData ?? {}) as Record<string, unknown>)
                  } else {
                    entry.reject(status?.comment ?? `OBS request failed (${status?.code ?? "unknown"})`)
                  }
                }
              }
            } catch {
              // Ignore malformed frames
            }
          }

          ws.onclose = () => {
            rejectAllPending("OBS disconnected")
            emit(ObsEvent.Disconnected())
            scheduleReconnect()
          }

          ws.onerror = () => {
            // Browser fires onclose immediately after onerror
          }
        }

        connect()

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            closed = true
            if (reconnectTimer !== null) {
              clearTimeout(reconnectTimer)
              reconnectTimer = null
            }
            rejectAllPending("Client closed")
            ws?.close()
            ws = null
          })
        )

        const call = (requestType: string, requestData: Record<string, unknown> = {}) =>
          Effect.tryPromise({
            try: () => callRaw(requestType, requestData),
            catch: (err) =>
              new ObsCommandError({
                reason: typeof err === "string" ? err : err instanceof Error ? err.message : "OBS command failed"
              })
          })

        const callVoid = (requestType: string, requestData: Record<string, unknown> = {}) =>
          call(requestType, requestData).pipe(Effect.asVoid)

        const windowBinding = (inputName: string) =>
          Effect.gen(function*() {
            const settings = yield* call("GetInputSettings", { inputName })
            const list = yield* call("GetInputPropertiesListPropertyItems", { inputName, propertyName: "window" })
            const inputSettings = (settings.inputSettings ?? {}) as Record<string, unknown>
            const items: ReadonlyArray<unknown> = Array.isArray(list.propertyItems) ? list.propertyItems : []
            const windows: Array<CaptureWindow> = items.flatMap((item) => {
              const { itemName, itemValue } = (item ?? {}) as { itemName?: unknown; itemValue?: unknown }
              return typeof itemName === "string" && typeof itemValue === "number"
                ? [{ name: itemName, id: itemValue }]
                : []
            })
            const boundId = typeof inputSettings.window === "number" ? inputSettings.window : 0
            return { boundId, windows } satisfies WindowBinding
          })

        return ObsClient.of({
          events: Stream.fromPubSub(pubsub),
          setScene: (sceneName) => callVoid("SetCurrentProgramScene", { sceneName }),
          toggleInputMute: (inputName) => callVoid("ToggleInputMute", { inputName }),
          startStream: callVoid("StartStream"),
          stopStream: callVoid("StopStream"),
          windowBinding,
          bindWindow: (inputName, windowId) =>
            callVoid("SetInputSettings", { inputName, inputSettings: { window: windowId }, overlay: true })
        })
      })
    )
}
