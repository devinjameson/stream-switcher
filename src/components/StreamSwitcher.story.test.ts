import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { DESKTOP_AUDIO_INPUT, STREAM_MIC_INPUT } from "../domain/Obs.ts"
import { sampleSnapshot } from "../testing/fakes.ts"
import {
  OpenApp,
  RebindWindows,
  StartStream,
  StopStream,
  StreamSwitcherMessage,
  StreamSwitcherNoDeps,
  SwitchScene,
  ToggleInputMute
} from "./StreamSwitcher.ts"

const synced = Effect.gen(function*() {
  const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
  s.send(StreamSwitcherMessage.SyncedObs({ snapshot: sampleSnapshot }))
  return s
})

describe("StreamSwitcher (Story)", () => {
  it.effect("starts disconnected, listening only for OBS and pin changes", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      assert.isFalse(s.model.connected)
      assert.isTrue(s.model.pinned)
      assert.deepStrictEqual(s.subscriptions, ["obs-events", "pin-changes"])
    }))

  it.effect("adopts the OBS snapshot and starts watching capture windows", () =>
    Effect.gen(function*() {
      const s = yield* synced
      assert.isTrue(s.model.connected)
      assert.strictEqual(s.model.currentScene, "1 - Camera Only")
      assert.include(s.subscriptions, "window-watch")
    }))

  it.effect("switches scenes through SwitchScene", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Brave + Cam" }))
        .expectExact(SwitchScene)
      assert.deepStrictEqual(s.pending[0]?.command.args, { sceneName: "2 - Brave + Cam" })
      s.resolve(SwitchScene, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("issues nothing for a mic click on Step Away", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ChangedProgramScene({ sceneName: "5 - Step Away (Muted)" }))
      s.send(StreamSwitcherMessage.ClickedMicToggle())
      assert.strictEqual(s.pending.length, 0)
    }))

  it.effect("toggles the stream mic and desktop audio by input name", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ClickedMicToggle()).expectExact(ToggleInputMute)
      assert.deepStrictEqual(s.pending[0]?.command.args, { inputName: STREAM_MIC_INPUT })
      s.resolve(ToggleInputMute, StreamSwitcherMessage.SucceededObsCommand())

      s.send(StreamSwitcherMessage.ClickedDesktopAudioToggle()).expectExact(ToggleInputMute)
      assert.deepStrictEqual(s.pending[0]?.command.args, { inputName: DESKTOP_AUDIO_INPUT })
      s.resolve(ToggleInputMute, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("arms Go Live on the first click and lets the confirmation expire", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
      assert.isTrue(s.model.confirmingStream)
      assert.include(s.subscriptions, "confirm-stream-timeout")

      s.send(StreamSwitcherMessage.ExpiredStreamConfirm())
      assert.isFalse(s.model.confirmingStream)
      assert.notInclude(s.subscriptions, "confirm-stream-timeout")
      assert.strictEqual(s.pending.length, 0)
    }))

  it.effect("starts and stops the stream on a confirmed second click, ticking the clock while live", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StartStream)
        .resolve(StartStream, StreamSwitcherMessage.SucceededObsCommand())

      s.send(StreamSwitcherMessage.ChangedStreamState({ active: true }))
      assert.include(s.subscriptions, "stream-clock")
      s.send(StreamSwitcherMessage.TickedStreamClock())
      assert.strictEqual(s.model.streamSeconds, 1)

      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StopStream)
        .resolve(StopStream, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("rebinds capture windows on each watch tick and shows a notice until it expires", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.TickedWindowWatch())
        .expectExact(RebindWindows)
        .resolve(RebindWindows, StreamSwitcherMessage.CheckedWindows({ reboundInputs: [] }))
      assert.isNull(s.model.notice)

      s.send(StreamSwitcherMessage.TickedWindowWatch())
        .expectExact(RebindWindows)
        .resolve(RebindWindows, StreamSwitcherMessage.CheckedWindows({ reboundInputs: ["Ghostty Terminal"] }))
      assert.include(s.model.notice ?? "", "Ghostty Terminal")
      assert.include(s.subscriptions, "notice-timeout")

      s.send(StreamSwitcherMessage.ExpiredNotice())
      assert.isNull(s.model.notice)
    }))

  it.effect("keeps an OBS failure until the next successful command", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Brave + Cam" }))
        .expectExact(SwitchScene)
        .resolve(SwitchScene, StreamSwitcherMessage.FailedObsCommand({ reason: "boom" }))
      assert.strictEqual(s.model.error, "boom")

      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Brave + Cam" }))
      assert.isNull(s.model.error)
      s.expectExact(SwitchScene).resolve(SwitchScene, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("launches native apps via OpenApp", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.send(StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/OBS.app" }))
        .expectExact(OpenApp)
        .resolve(OpenApp, Component.noop)
    }))
})
