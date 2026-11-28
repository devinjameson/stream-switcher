import { Context, Effect, Layer, PubSub, Stream } from "effect"

interface WebKitMessageHandler {
  postMessage(payload: Record<string, unknown>): void
}

interface SwitcherWindow extends Window {
  readonly STREAM_SWITCHER_CONFIG?: {
    readonly ws_port?: number
    readonly ws_password?: string
  }
  readonly INITIAL_PINNED?: boolean
  onPinStateChanged?: (pinned: boolean) => void
  readonly webkit?: {
    readonly messageHandlers?: {
      readonly native?: WebKitMessageHandler
    }
  }
}

export const readHostConfig = (): { readonly port: number; readonly password: string; readonly initialPinned: boolean } => {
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
      const pubsub = yield* PubSub.dropping<boolean>({ capacity: 16 })
      const win = window as SwitcherWindow

      win.onPinStateChanged = (pinned: boolean) => {
        PubSub.publishUnsafe(pubsub, pinned)
      }

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          delete win.onPinStateChanged
        })
      )

      const post = (payload: Record<string, unknown>) =>
        Effect.sync(() => {
          win.webkit?.messageHandlers?.native?.postMessage(payload)
        })

      return NativeBridge.of({
        pinChanges: Stream.fromPubSub(pubsub),
        togglePin: post({ action: "togglePin" }),
        openApp: (path) => post({ action: "openApp", path })
      })
    })
  )
}
