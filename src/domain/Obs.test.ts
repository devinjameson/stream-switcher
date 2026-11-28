import { assert, describe, it } from "@effect/vitest"
import { formatStreamClock, pickReplacementWindow } from "./Obs.ts"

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
