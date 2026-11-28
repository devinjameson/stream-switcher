import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import {
  OpenApp,
  StartStream,
  StopStream,
  StreamSwitcherMessage,
  StreamSwitcherNoDeps,
  SwitchScene,
  ToggleInputMute
} from "./StreamSwitcher.ts"

const sampleSnapshot = {
  scenes: [
    { sceneName: "1 - Camera Only" },
    { sceneName: "2 - Brave + Cam" },
    { sceneName: "5 - Step Away (Muted)" },
    { sceneName: "_Corner Cam" }
  ],
  currentScene: "1 - Camera Only",
  micMuted: false,
  desktopMuted: true,
  streaming: false,
  streamSeconds: 0
}

describe("StreamSwitcher (Story)", () => {
  it.effect("syncs OBS state, switches scenes, and locks mic on Step Away", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      assert.isFalse(s.model.connected)
      assert.deepStrictEqual(s.subscriptions, ["obs-events", "pin-changes"])

      s.send(StreamSwitcherMessage.SyncedObs({ snapshot: sampleSnapshot }))
      assert.isTrue(s.model.connected)
      assert.strictEqual(s.model.currentScene, "1 - Camera Only")

      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Brave + Cam" }))
        .expectExact(SwitchScene)
      assert.deepStrictEqual(s.pending[0]?.command.args, { sceneName: "2 - Brave + Cam" })
      s.resolve(SwitchScene, StreamSwitcherMessage.SucceededObsCommand())

      s.send(StreamSwitcherMessage.ChangedProgramScene({ sceneName: "5 - Step Away (Muted)" }))
      // Clicking mic on Step Away is a pure no-op: no command issued
      s.send(StreamSwitcherMessage.ClickedMicToggle())
      assert.strictEqual(s.pending.length, 0)

      // Back on camera, mic toggle issues ToggleInputMute
      s.send(StreamSwitcherMessage.ChangedProgramScene({ sceneName: "1 - Camera Only" }))
      s.send(StreamSwitcherMessage.ClickedMicToggle())
        .expectExact(ToggleInputMute)
        .resolve(ToggleInputMute, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("requires two clicks to Go Live / End Stream and expires confirmation via Subscription", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.send(StreamSwitcherMessage.SyncedObs({ snapshot: sampleSnapshot }))

      // First click enters confirmation and registers timeout Subscription
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
      assert.isTrue(s.model.confirmingStream)
      assert.include(s.subscriptions, "confirm-stream-timeout")

      // Timeout expires cleanly without starting stream
      s.send(StreamSwitcherMessage.ExpiredStreamConfirm())
      assert.isFalse(s.model.confirmingStream)
      assert.notInclude(s.subscriptions, "confirm-stream-timeout")

      // Two clicks in a row starts stream
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StartStream)
        .resolve(StartStream, StreamSwitcherMessage.SucceededObsCommand())

      // Stream goes live -> stream-clock Subscription starts and ticks
      s.send(StreamSwitcherMessage.ChangedStreamState({ active: true }))
      assert.include(s.subscriptions, "stream-clock")
      s.send(StreamSwitcherMessage.TickedStreamClock())
      assert.strictEqual(s.model.streamSeconds, 1)

      // Two clicks stops stream
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StopStream)
        .resolve(StopStream, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("launches native apps via OpenApp command", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.send(StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/OBS.app" }))
        .expectExact(OpenApp)
        .resolve(OpenApp, Component.noop)
    }))
})
