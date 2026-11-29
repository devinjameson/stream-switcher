import { DESKTOP_AUDIO_INPUT, offlineObsState, STREAM_MIC_INPUT } from "#domain/Obs"
import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { sampleObsState } from "./testing/fakes.ts"
import {
  OpenApp,
  RelinkCaptures,
  StartStream,
  StopStream,
  StreamSwitcherMessage,
  StreamSwitcherNoDeps,
  SwitchScene,
  ToggleInputMute
} from "./StreamSwitcher.ts"

const live = { ...sampleObsState, streamStartedAt: 1_000 }

const connected = Effect.gen(function*() {
  const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
  s.loaded("obs", sampleObsState)
  return s
})

describe("StreamSwitcher (Story)", () => {
  it.effect("listens only for pin changes until OBS connects", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.loaded("obs", offlineObsState)
      assert.isTrue(s.model.pinned)
      assert.deepStrictEqual(s.subscriptions, ["pin-changes"])
    }))

  it.effect("watches capture windows once OBS is connected", () =>
    Effect.gen(function*() {
      const s = yield* connected
      assert.include(s.subscriptions, "capture-watch")
      assert.notInclude(s.subscriptions, "stream-clock")
    }))

  it.effect("switches scenes through SwitchScene", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Cams + Brave" })).expectExact(SwitchScene)
      assert.deepStrictEqual(s.pending[0]?.command.args, { sceneName: "2 - Cams + Brave" })
      s.resolve(SwitchScene, Component.noop)
    }))

  it.effect("issues nothing for a mic click on Step Away", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.loaded("obs", { ...sampleObsState, currentScene: "5 - Step Away (Muted)" })
      s.send(StreamSwitcherMessage.ClickedMicToggle())
      assert.strictEqual(s.pending.length, 0)
    }))

  it.effect("toggles the stream mic and desktop audio by input name", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedMicToggle()).expectExact(ToggleInputMute)
      assert.deepStrictEqual(s.pending[0]?.command.args, { inputName: STREAM_MIC_INPUT })
      s.resolve(ToggleInputMute, Component.noop)

      s.send(StreamSwitcherMessage.ClickedDesktopAudioToggle()).expectExact(ToggleInputMute)
      assert.deepStrictEqual(s.pending[0]?.command.args, { inputName: DESKTOP_AUDIO_INPUT })
      s.resolve(ToggleInputMute, Component.noop)
    }))

  it.effect("arms Go Live on the first click and lets the confirmation expire", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
      assert.strictEqual(s.model.confirming, "GoLive")
      assert.include(s.subscriptions, "confirm-stream-timeout")

      s.send(StreamSwitcherMessage.ExpiredStreamConfirm())
      assert.isNull(s.model.confirming)
      assert.notInclude(s.subscriptions, "confirm-stream-timeout")
      assert.strictEqual(s.pending.length, 0)
    }))

  it.effect("starts on a confirmed click, runs the clock while live, and stops on a confirmed click", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StartStream)
        .resolve(StartStream, Component.noop)

      s.loaded("obs", live)
      assert.include(s.subscriptions, "stream-clock")
      s.send(StreamSwitcherMessage.TickedStreamClock({ now: 4_000 }))
      assert.strictEqual(s.model.now, 4_000)

      s.send(StreamSwitcherMessage.ClickedStreamToggle())
        .send(StreamSwitcherMessage.ClickedStreamToggle())
        .expectExact(StopStream)
        .resolve(StopStream, Component.noop)
    }))

  it.effect("re-arms instead of acting when OBS changes the stream between clicks", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
      s.loaded("obs", live)
      s.send(StreamSwitcherMessage.ClickedStreamToggle())
      assert.strictEqual(s.pending.length, 0)
      assert.strictEqual(s.model.confirming, "End")
    }))

  it.effect("relinks captures on each watch tick and shows a notice until it expires", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.TickedCaptureWatch())
        .expectExact(RelinkCaptures)
        .resolve(RelinkCaptures, StreamSwitcherMessage.CompletedRelinkCaptures({ relinkedInputs: [] }))
      assert.isNull(s.model.notice)

      s.send(StreamSwitcherMessage.TickedCaptureWatch())
        .expectExact(RelinkCaptures)
        .resolve(RelinkCaptures, StreamSwitcherMessage.CompletedRelinkCaptures({ relinkedInputs: ["Ghostty Terminal"] }))
      assert.include(s.model.notice ?? "", "Ghostty Terminal")
      assert.include(s.subscriptions, "notice-timeout")

      s.send(StreamSwitcherMessage.ExpiredNotice())
      assert.isNull(s.model.notice)
    }))

  it.effect("shows a failed scene switch until the next click", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Cams + Brave" }))
        .expectExact(SwitchScene)
        .resolve(SwitchScene, StreamSwitcherMessage.FailedSwitchScene({ reason: "boom" }))
      assert.strictEqual(s.model.error, "boom")

      s.send(StreamSwitcherMessage.ClickedScene({ sceneName: "2 - Cams + Brave" }))
      assert.isNull(s.model.error)
      s.expectExact(SwitchScene).resolve(SwitchScene, Component.noop)
    }))

  it.effect("opens each quick-launch app by its path", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.loaded("obs", offlineObsState)
      const opens = [
        [StreamSwitcherMessage.ClickedLaunchObs(), "/Applications/OBS.app"],
        [StreamSwitcherMessage.ClickedOpenObs(), "/Applications/OBS.app"],
        [StreamSwitcherMessage.ClickedOpenChat(), "/Applications/Social Stream.app"],
        [StreamSwitcherMessage.ClickedOpenBrave(), "/Applications/Brave Browser.app"]
      ] as const
      for (const [message, path] of opens) {
        s.send(message).expectExact(OpenApp)
        assert.deepStrictEqual(s.pending[0]?.command.args, { path })
        s.resolve(OpenApp, Component.noop)
      }
    }))
})
