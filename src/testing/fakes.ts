import { Context, Effect, Layer, PubSub, Stream } from "effect"
import {
  type CaptureWindow,
  ObsCommandError,
  ObsEvent,
  type ObsSnapshot,
  STREAM_MIC_INPUT
} from "../domain/Obs.ts"
import { NativeBridge } from "../services/NativeBridge.ts"
import { ObsClient } from "../services/ObsClient.ts"

export const sampleSnapshot: ObsSnapshot = {
  scenes: [
    { sceneName: "1 - Camera Only" },
    { sceneName: "2 - Brave + Cam" },
    { sceneName: "4 - Terminal + Cam" },
    { sceneName: "5 - Step Away (Muted)" },
    { sceneName: "_Corner Cam" }
  ],
  currentScene: "1 - Camera Only",
  micMuted: false,
  desktopMuted: true,
  streaming: false,
  streamSeconds: 0
}

export interface FakeObsState {
  snapshot: ObsSnapshot
  windows: ReadonlyArray<CaptureWindow>
  readonly bound: Map<string, number>
  failNextCommand: string | null
}

export class FakeObs extends Context.Service<FakeObs, {
  readonly state: FakeObsState
  readonly events: PubSub.PubSub<ObsEvent>
  readonly connect: Effect.Effect<void>
  readonly disconnect: Effect.Effect<void>
  reopenWindow(appName: string, newId: number): Effect.Effect<void>
}>()("test/FakeObs") {
  static readonly layer = Layer.effect(
    FakeObs,
    Effect.gen(function*() {
      const events = yield* PubSub.unbounded<ObsEvent>()
      const state: FakeObsState = {
        snapshot: sampleSnapshot,
        windows: [
          { name: "[Brave Browser] Stream", id: 101 },
          { name: "[T3 Code (Beta)] T3 Code (Beta)", id: 102 },
          { name: "[Ghostty] ~", id: 103 }
        ],
        bound: new Map([["Brave Stream Browser", 101], ["T3 Code Window", 102], ["Ghostty Terminal", 103]]),
        failNextCommand: null
      }
      const emit = (event: ObsEvent) => PubSub.publish(events, event).pipe(Effect.asVoid)

      return FakeObs.of({
        state,
        events,
        connect: Effect.suspend(() =>
          emit(ObsEvent.Connected()).pipe(Effect.andThen(emit(ObsEvent.Synced({ snapshot: state.snapshot }))))
        ),
        disconnect: emit(ObsEvent.Disconnected()),
        reopenWindow: (appName, newId) =>
          Effect.sync(() => {
            state.windows = state.windows.map((w) => w.name.startsWith(`[${appName}`) ? { ...w, id: newId } : w)
          })
      })
    })
  )
}

const fakeObsClient = Layer.effect(
  ObsClient,
  Effect.gen(function*() {
    const { state, events } = yield* FakeObs
    const emit = (event: ObsEvent) => PubSub.publish(events, event).pipe(Effect.asVoid)

    const command = (apply: () => ObsEvent | null) =>
      Effect.suspend(() => {
        const reason = state.failNextCommand
        if (reason !== null) {
          state.failNextCommand = null
          return Effect.fail(new ObsCommandError({ reason }))
        }
        const event = apply()
        return event === null ? Effect.void : emit(event)
      })

    const setStreaming = (active: boolean) =>
      command(() => {
        state.snapshot = { ...state.snapshot, streaming: active }
        return ObsEvent.StreamStateChanged({ active })
      })

    return ObsClient.of({
      events: Stream.fromPubSub(events),
      setScene: (sceneName) =>
        command(() => {
          state.snapshot = { ...state.snapshot, currentScene: sceneName }
          return ObsEvent.ProgramSceneChanged({ sceneName })
        }),
      toggleInputMute: (inputName) =>
        command(() => {
          const isMic = inputName === STREAM_MIC_INPUT
          const muted = isMic ? !state.snapshot.micMuted : !state.snapshot.desktopMuted
          state.snapshot = isMic ? { ...state.snapshot, micMuted: muted } : { ...state.snapshot, desktopMuted: muted }
          return ObsEvent.InputMuteChanged({ inputName, muted })
        }),
      startStream: setStreaming(true),
      stopStream: setStreaming(false),
      windowBinding: (inputName) =>
        Effect.sync(() => ({ boundId: state.bound.get(inputName) ?? 0, windows: state.windows })),
      bindWindow: (inputName, windowId) =>
        command(() => {
          state.bound.set(inputName, windowId)
          return null
        })
    })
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
      hostSetsPin: (pinned) => PubSub.publish(pinChanges, pinned).pipe(Effect.asVoid)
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

export const FakeHost = Layer.mergeAll(
  fakeObsClient.pipe(Layer.provideMerge(FakeObs.layer)),
  fakeBridgeLayers
)
