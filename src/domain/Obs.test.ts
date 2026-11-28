import { assert, describe, it } from "@effect/vitest"
import { applyObsEvent, formatStreamClock, ObsEvent, offlineObsState, pickReplacementWindow, streamSecondsAt } from "./Obs.ts"

const windows = [
  { name: "[Brave Browser] Stream", id: 10 },
  { name: "[Ghostty] ~", id: 20 },
  { name: "[Ghostty] scratch", id: 21 },
  { name: "[T3 Code (Beta)] T3 Code (Beta)", id: 30 }
]

describe("pickReplacementWindow", () => {
  it("keeps a binding whose window is still open", () => {
    assert.isNull(pickReplacementWindow({ boundId: 21, windows }, "Ghostty"))
  })

  it("picks the app's first open window when the bound one is gone", () => {
    assert.strictEqual(pickReplacementWindow({ boundId: 99, windows }, "Ghostty"), 20)
  })

  it("matches app names that carry a suffix", () => {
    assert.strictEqual(pickReplacementWindow({ boundId: 99, windows }, "T3 Code"), 30)
  })

  it("never rebinds to another app's window", () => {
    assert.isNull(pickReplacementWindow({ boundId: 20, windows: [windows[0]!] }, "Ghostty"))
  })

  it("ignores the empty window entry", () => {
    assert.isNull(pickReplacementWindow({ boundId: 99, windows: [{ name: "[Ghostty]", id: 0 }] }, "Ghostty"))
  })
})

describe("formatStreamClock", () => {
  it("pads hours, minutes and seconds", () => {
    assert.strictEqual(formatStreamClock(3723), "01:02:03")
  })

  it("clamps negatives and drops fractions", () => {
    assert.strictEqual(formatStreamClock(-5), "00:00:00")
    assert.strictEqual(formatStreamClock(59.9), "00:00:59")
  })
})

describe("applyObsEvent", () => {
  const synced = applyObsEvent(offlineObsState, ObsEvent.Synced({
    snapshot: {
      scenes: [{ sceneName: "1 - Camera Only" }],
      currentScene: "1 - Camera Only",
      micMuted: false,
      desktopMuted: true,
      streaming: true,
      streamSeconds: 90
    }
  }), 100_000)

  it("adopts a snapshot and back-dates a running stream's start", () => {
    assert.isTrue(synced.connected)
    assert.strictEqual(synced.streamStartedAt, 10_000)
    assert.strictEqual(streamSecondsAt(synced, 100_000), 90)
  })

  it("follows scene, mute and stream events", () => {
    const scene = applyObsEvent(synced, ObsEvent.ProgramSceneChanged({ sceneName: "2 - Brave + Cam" }), 0)
    assert.strictEqual(scene.currentScene, "2 - Brave + Cam")
    assert.isTrue(applyObsEvent(synced, ObsEvent.InputMuteChanged({ inputName: "Stream Mic", muted: true }), 0).micMuted)
    assert.isFalse(applyObsEvent(synced, ObsEvent.InputMuteChanged({ inputName: "Desktop Audio", muted: false }), 0).desktopMuted)
    assert.strictEqual(applyObsEvent(synced, ObsEvent.InputMuteChanged({ inputName: "Other", muted: true }), 0), synced)
    assert.isNull(applyObsEvent(synced, ObsEvent.StreamStateChanged({ active: false }), 0).streamStartedAt)
  })

  it("keeps the original start when a running stream reports active again", () => {
    assert.strictEqual(applyObsEvent(synced, ObsEvent.StreamStateChanged({ active: true }), 500_000).streamStartedAt, 10_000)
  })

  it("forgets everything on disconnect", () => {
    assert.deepStrictEqual(applyObsEvent(synced, ObsEvent.Disconnected(), 0), offlineObsState)
  })
})

describe("streamSecondsAt", () => {
  it("is 0 when offline and never negative", () => {
    assert.strictEqual(streamSecondsAt(offlineObsState, 5_000), 0)
    assert.strictEqual(streamSecondsAt({ ...offlineObsState, streamStartedAt: 5_000 }, 1_000), 0)
  })
})
