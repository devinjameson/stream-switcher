import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Stream } from "effect"
import { NativeBridge } from "./NativeBridge.ts"

type HostWindow = Window & {
  onPinStateChanged?: (pinned: boolean) => void
  webkit?: { messageHandlers: { native: { postMessage(payload: unknown): void } } }
}

describe("NativeBridge.layerWebKit", () => {
  it.effect("delivers host pin changes to every subscriber and posts actions to the host", () =>
    Effect.gen(function*() {
      const win = window as HostWindow
      const posted: Array<unknown> = []
      win.webkit = { messageHandlers: { native: { postMessage: (payload) => posted.push(payload) } } }

      const bridge = yield* NativeBridge
      const first = yield* bridge.pinChanges.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild)
      const second = yield* bridge.pinChanges.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild)
      yield* Effect.yieldNow
      win.onPinStateChanged?.(false)
      win.onPinStateChanged?.(true)
      assert.deepStrictEqual([...yield* Fiber.join(first)], [false, true])
      assert.deepStrictEqual([...yield* Fiber.join(second)], [false, true])

      yield* bridge.togglePin
      yield* bridge.openApp("/Applications/OBS.app")
      assert.deepStrictEqual(posted, [{ action: "togglePin" }, { action: "openApp", path: "/Applications/OBS.app" }])
      delete win.webkit
    }).pipe(Effect.provide(NativeBridge.layerWebKit)))

  it.effect("removes the host callback when the layer closes", () =>
    Effect.gen(function*() {
      yield* Effect.scoped(Effect.provide(Effect.asVoid(NativeBridge.useSync((bridge) => bridge)), NativeBridge.layerWebKit))
      assert.isUndefined((window as HostWindow).onPinStateChanged)
    }))
})
