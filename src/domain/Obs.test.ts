import { assert, describe, it } from "@effect/vitest"
import {
  activeExtraStreams,
  applyObsEvent,
  describeScene,
  formatStreamClock,
  ObsEvent,
  offlineObsState,
  pickReplacementCamera,
  pickReplacementWindow,
  streamSecondsAt
} from "./Obs.ts"

const windows = [
  { name: "[Brave Browser] Stream", id: 10 },
  { name: "[Ghostty] ~", id: 20 },
  { name: "[Ghostty] scratch", id: 21 },
  { name: "[T3 Code (Beta)] T3 Code (Beta)", id: 30 },
  { name: "[qemu-system-aarch64] Window", id: 40 },
  { name: "[qemu-system-aarch64] Android Emulator - Pixel:5554", id: 41 }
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

  it("picks the window with the title when the app has several", () => {
    assert.strictEqual(pickReplacementWindow({ boundId: 99, windows }, "qemu-system-aarch64", "Android Emulator"), 41)
  })

  it("never rebinds to another app's window", () => {
    assert.isNull(pickReplacementWindow({ boundId: 20, windows: [windows[0]!] }, "Ghostty"))
  })

  it("ignores the empty window entry", () => {
    assert.isNull(pickReplacementWindow({ boundId: 99, windows: [{ name: "[Ghostty]", id: 0 }] }, "Ghostty"))
  })
})

describe("activeExtraStreams", () => {
  it("picks running Aitum outputs only", () => {
    assert.deepStrictEqual(
      activeExtraStreams([
        { outputName: "adv_stream", outputActive: true },
        { outputName: "virtualcam_output", outputActive: true },
        { outputName: "aitum_multi_output_X", outputActive: true },
        { outputName: "aitum_multi_output_YouTube", outputActive: false }
      ]),
      ["aitum_multi_output_X"]
    )
  })
})

describe("pickReplacementCamera", () => {
  const devices = [
    { name: "Studio Display Camera", id: "studio", enabled: true },
    { name: "Opal Composer", id: "old", enabled: false },
    { name: "Opal Composer", id: "new", enabled: true }
  ]

  it("keeps a binding whose device is live", () => {
    assert.isNull(pickReplacementCamera({ boundId: "new", boundName: "Opal Composer", devices }))
  })

  it("moves to the live device with the same name", () => {
    assert.strictEqual(pickReplacementCamera({ boundId: "old", boundName: "Opal Composer", devices }), "new")
  })

  it("never switches to a different camera", () => {
    assert.isNull(pickReplacementCamera({ boundId: "gone", boundName: "Opal C1", devices }))
  })
})

describe("describeScene", () => {
  it("drops the number prefix and picks an icon by name", () => {
    assert.deepStrictEqual(
      [
        "1 - Me + Friend",
        "2 - Cams + Brave",
        "3 - Cams + T3 Code + Brave",
        "4 - Cams + Ghostty + Brave",
        "5 - Step Away (Muted)",
        "6 - Cams + Emulator + Brave",
        "Intro"
      ].map((name) => {
        const { icon, title, isAway } = describeScene(name)
        return { icon, title, isAway }
      }),
      [
        { icon: "guest", title: "Me + Friend", isAway: false },
        { icon: "browser", title: "Cams + Brave", isAway: false },
        { icon: "code", title: "Cams + T3 Code + Brave", isAway: false },
        { icon: "terminal", title: "Cams + Ghostty + Brave", isAway: false },
        { icon: "away", title: "Step Away (Muted)", isAway: true },
        { icon: "phone", title: "Cams + Emulator + Brave", isAway: false },
        { icon: "scene", title: "Intro", isAway: false }
      ]
    )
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
      scenes: [{ sceneName: "1 - Me + Friend" }],
      currentScene: "1 - Me + Friend",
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
    const scene = applyObsEvent(synced, ObsEvent.ProgramSceneChanged({ sceneName: "2 - Cams + Brave" }), 0)
    assert.strictEqual(scene.currentScene, "2 - Cams + Brave")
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
