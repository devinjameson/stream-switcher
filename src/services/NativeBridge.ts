import { Context, Effect, Layer, PubSub, Stream } from "effect"

interface SwitcherWindow extends Window {
  readonly STREAM_SWITCHER_CONFIG?: {
    readonly ws_port?: number
    readonly ws_password?: string
  }
  readonly INITIAL_PINNED?: boolean
  onPinStateChanged?: (pinned: boolean) => void
  readonly webkit?: {
    readonly messageHandlers?: {
      readonly native?: { postMessage(payload: Record<string, unknown>): void }
    }
  }
}

export interface HostConfig {
  readonly port: number
  readonly password: string
  readonly initialPinned: boolean
}

export const readHostConfig = (): HostConfig => {
  const win = window as SwitcherWindow
  return {
    port: win.STREAM_SWITCHER_CONFIG?.ws_port ?? 4455,
    password: win.STREAM_SWITCHER_CONFIG?.ws_password ?? "",
    initialPinned: win.INITIAL_PINNED !== false
  }
}

export class NativeBridge extends Context.Service<NativeBridge, {
  readonly pinChanges: Stream.Stream<boolean>
  readonly togglePin: Effect.Effect<void>
  openApp(path: string): Effect.Effect<void>
}>()("app/NativeBridge") {
  static readonly layerWebKit = Layer.effect(
    NativeBridge,
    Effect.gen(function*() {
      const win = window as SwitcherWindow
      const pinChanges = yield* PubSub.unbounded<boolean>()
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          win.onPinStateChanged = (pinned) => PubSub.publishUnsafe(pinChanges, pinned)
        }),
        () =>
          Effect.sync(() => {
            delete win.onPinStateChanged
          })
      )
      const post = (payload: Record<string, unknown>) =>
        Effect.sync(() => win.webkit?.messageHandlers?.native?.postMessage(payload))

      return NativeBridge.of({
        pinChanges: Stream.fromPubSub(pinChanges),
        togglePin: post({ action: "togglePin" }),
        openApp: (path) => post({ action: "openApp", path })
      })
    })
  )
}
