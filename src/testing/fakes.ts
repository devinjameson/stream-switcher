import {
  CAMERA_INPUT,
  type CameraDevice,
  type CaptureWindow,
  type ObsSnapshot,
  type ObsState,
  STREAM_MIC_INPUT
} from "#domain/Obs"
import { authenticate } from "#domain/ObsProtocol"
import { Context, Effect, Layer, PubSub, Stream } from "effect"
import { Socket } from "effect/socket"
import { NativeBridge } from "../host/services/NativeBridge.ts"
import { ObsConnection } from "../obs/services/ObsClient.ts"

export const sampleSnapshot: ObsSnapshot = {
  scenes: [
    { sceneName: "1 - Me + Friend" },
    { sceneName: "2 - Cams + Brave" },
    { sceneName: "4 - Cams + Ghostty + Brave" },
    { sceneName: "5 - Step Away (Muted)" },
    { sceneName: "6 - Cams + Emulator + Brave" },
    { sceneName: "_Corner Cam" }
  ],
  currentScene: "1 - Me + Friend",
  micMuted: false,
  desktopMuted: true,
  streaming: false,
  streamSeconds: 0
}

export const sampleObsState: ObsState = {
  connected: true,
  scenes: sampleSnapshot.scenes,
  currentScene: sampleSnapshot.currentScene,
  micMuted: false,
  desktopMuted: true,
  streamStartedAt: null
}

const PASSWORD = "fake-obs-password"
const SALT = "fake-salt"
const CHALLENGE = "fake-challenge"

type Listener = (event: Socket.WebSocketEvent) => void
type EventType = "open" | "message" | "error" | "close"

interface ObsRequest {
  readonly requestType: string
  readonly requestId: string
  readonly requestData: Record<string, any>
}

export class FakeObsServer {
  snapshot: ObsSnapshot = sampleSnapshot
  windows: ReadonlyArray<CaptureWindow> = [
    { name: "[Brave Browser] Stream", id: 101 },
    { name: "[T3 Code (Beta)] T3 Code (Beta)", id: 102 },
    { name: "[Ghostty] ~", id: 103 },
    { name: "[qemu-system-aarch64] Window", id: 104 },
    { name: "[qemu-system-aarch64] Android Emulator - Pixel:5554", id: 105 }
  ]
  readonly bound = new Map([["Brave Stream Browser", 101], ["T3 Code Window", 102], ["Ghostty Terminal", 103], ["Android Emulator", 105]])
  cameras: ReadonlyArray<CameraDevice> = [
    { name: "Studio Display Camera", id: "studio-1", enabled: true },
    { name: "Opal Composer", id: "opal-1", enabled: true }
  ]
  boundCamera = "opal-1"
  readonly sideOutputs = new Map([["virtualcam_output", true], ["aitum_multi_output_X", false]])
  failNextCommand: string | null = null
  running = true
  private readonly clients = new Set<FakeObsSocket>()

  connect(): Socket.WebSocketLike {
    const client = new FakeObsSocket(this)
    this.clients.add(client)
    return client
  }

  start() {
    this.running = true
  }

  stop() {
    this.running = false
    this.snapshot = { ...this.snapshot, streaming: false }
    for (const client of this.clients) client.dropFromServer()
    this.clients.clear()
  }

  reopenWindow(appName: string, newId: number) {
    this.windows = this.windows.map((w) => w.name.startsWith(`[${appName}`) ? { ...w, id: newId } : w)
  }

  reregisterCamera(name: string, newId: string) {
    this.cameras = [
      ...this.cameras.map((c) => c.name === name ? { ...c, enabled: false } : c),
      { name, id: newId, enabled: true }
    ]
  }

  forget(client: FakeObsSocket) {
    this.clients.delete(client)
  }

  respond(request: ObsRequest): {
    readonly ok: boolean
    readonly comment?: string
    readonly data?: unknown
    readonly event?: { readonly eventType: string; readonly eventData: unknown }
  } {
    const { requestType, requestData } = request
    const failure = this.failNextCommand
    if (failure !== null && requestType.startsWith("Set")) {
      this.failNextCommand = null
      return { ok: false, comment: failure }
    }
    switch (requestType) {
      case "GetSceneList":
        return {
          ok: true,
          data: {
            currentProgramSceneName: this.snapshot.currentScene,
            scenes: [...this.snapshot.scenes].reverse()
          }
        }
      case "GetInputMute":
        return {
          ok: true,
          data: {
            inputMuted: requestData.inputName === STREAM_MIC_INPUT ? this.snapshot.micMuted : this.snapshot.desktopMuted
          }
        }
      case "GetStreamStatus":
        return { ok: true, data: { outputActive: this.snapshot.streaming, outputTimecode: "00:00:00.000" } }
      case "SetCurrentProgramScene":
        this.snapshot = { ...this.snapshot, currentScene: requestData.sceneName }
        return {
          ok: true,
          event: { eventType: "CurrentProgramSceneChanged", eventData: { sceneName: requestData.sceneName } }
        }
      case "ToggleInputMute": {
        const isMic = requestData.inputName === STREAM_MIC_INPUT
        const inputMuted = isMic ? !this.snapshot.micMuted : !this.snapshot.desktopMuted
        this.snapshot = isMic ? { ...this.snapshot, micMuted: inputMuted } : { ...this.snapshot, desktopMuted: inputMuted }
        return {
          ok: true,
          data: { inputMuted },
          event: { eventType: "InputMuteStateChanged", eventData: { inputName: requestData.inputName, inputMuted } }
        }
      }
      case "StartStream":
      case "StopStream": {
        const outputActive = requestType === "StartStream"
        this.snapshot = { ...this.snapshot, streaming: outputActive }
        return { ok: true, event: { eventType: "StreamStateChanged", eventData: { outputActive } } }
      }
      case "GetOutputList":
        return {
          ok: true,
          data: {
            outputs: [
              { outputName: "adv_stream", outputActive: this.snapshot.streaming },
              ...[...this.sideOutputs].map(([outputName, outputActive]) => ({ outputName, outputActive }))
            ]
          }
        }
      case "StopOutput":
        if (this.sideOutputs.get(requestData.outputName) !== true) return { ok: false, comment: "Output not active" }
        this.sideOutputs.set(requestData.outputName, false)
        return { ok: true }
      case "GetInputSettings":
        return requestData.inputName === CAMERA_INPUT
          ? { ok: true, data: { inputSettings: { device: this.boundCamera, device_name: "Opal Composer" } } }
          : { ok: true, data: { inputSettings: { window: this.bound.get(requestData.inputName) ?? 0 } } }
      case "GetInputPropertiesListPropertyItems":
        return {
          ok: true,
          data: {
            propertyItems: requestData.propertyName === "device"
              ? this.cameras.map((c) => ({ itemName: c.name, itemValue: c.id, itemEnabled: c.enabled }))
              : this.windows.map((w) => ({ itemName: w.name, itemValue: w.id, itemEnabled: true }))
          }
        }
      case "SetInputSettings":
        if (requestData.inputName === CAMERA_INPUT) this.boundCamera = requestData.inputSettings.device
        else this.bound.set(requestData.inputName, requestData.inputSettings.window)
        return { ok: true }
      default:
        return { ok: false, comment: `Unknown request ${requestType}` }
    }
  }
}

class FakeObsSocket implements Socket.WebSocketLike {
  readyState = 0
  private readonly listeners: Record<EventType, Map<Listener, Listener>> = {
    open: new Map(),
    message: new Map(),
    error: new Map(),
    close: new Map()
  }

  private readonly server: FakeObsServer

  constructor(server: FakeObsServer) {
    this.server = server
  }

  addEventListener(type: EventType, listener: Listener, options?: { readonly once?: boolean }) {
    const wrapped: Listener = options?.once
      ? (event) => {
        this.listeners[type].delete(listener)
        listener(event)
      }
      : listener
    this.listeners[type].set(listener, wrapped)
    if (type === "open") this.handshake()
  }

  removeEventListener(type: EventType, listener: Listener) {
    this.listeners[type].delete(listener)
  }

  close() {
    this.readyState = 3
    this.server.forget(this)
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    const frame = JSON.parse(String(data)) as { op: number; d: any }
    if (frame.op === 1) {
      if (frame.d.authentication !== authenticate(PASSWORD, SALT, CHALLENGE)) {
        this.dropFromServer(4009)
        return
      }
      this.deliver({ op: 2, d: { negotiatedRpcVersion: 1 } })
    }
    if (frame.op === 6) {
      const request = frame.d as ObsRequest
      const result = this.server.respond(request)
      this.deliver({
        op: 7,
        d: {
          requestType: request.requestType,
          requestId: request.requestId,
          requestStatus: result.ok ? { result: true, code: 100 } : { result: false, code: 600, comment: result.comment },
          ...(result.data !== undefined && { responseData: result.data })
        }
      })
      if (result.event) this.deliver({ op: 5, d: { ...result.event, eventIntent: 0 } })
    }
  }

  dropFromServer(code = 1001) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit("close", { type: "close", code })
  }

  private handshake() {
    if (this.readyState !== 0) return
    if (!this.server.running) {
      this.dropFromServer(1006)
      return
    }
    this.readyState = 1
    this.emit("open", { type: "open" })
    this.deliver({
      op: 0,
      d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1, authentication: { challenge: CHALLENGE, salt: SALT } }
    })
  }

  private deliver(frame: unknown) {
    this.emit("message", { type: "message", data: JSON.stringify(frame) })
  }

  private emit(type: EventType, event: Socket.WebSocketEvent) {
    for (const listener of [...this.listeners[type].values()]) listener(event)
  }
}

export class FakeObs extends Context.Service<FakeObs, FakeObsServer>()("test/FakeObs") {}

const fakeObsLayers = Layer.effectContext(
  Effect.sync(() => {
    const server = new FakeObsServer()
    return Context.make(FakeObs, server).pipe(
      Context.add(Socket.WebSocketConstructor, () => server.connect()),
      Context.add(ObsConnection, { url: "ws://fake-obs", password: PASSWORD })
    )
  })
)

export interface FakeBridgeState {
  readonly opened: Array<string>
  pinToggles: number
}

export class FakeBridge extends Context.Service<FakeBridge, {
  readonly state: FakeBridgeState
  hostSetsPin(pinned: boolean): Effect.Effect<void>
}>()("test/FakeBridge") {}

const fakeBridgeLayers = Layer.effectContext(
  Effect.gen(function*() {
    const pinChanges = yield* PubSub.unbounded<boolean>()
    const state: FakeBridgeState = { opened: [], pinToggles: 0 }
    return Context.make(FakeBridge, {
      state,
      hostSetsPin: (pinned) => Effect.asVoid(PubSub.publish(pinChanges, pinned))
    }).pipe(
      Context.add(NativeBridge, {
        pinChanges: Stream.fromPubSub(pinChanges),
        togglePin: Effect.sync(() => {
          state.pinToggles += 1
        }),
        openApp: (path) =>
          Effect.sync(() => {
            state.opened.push(path)
          })
      })
    )
  })
)

export const FakePlatform = Layer.mergeAll(fakeObsLayers, fakeBridgeLayers)
