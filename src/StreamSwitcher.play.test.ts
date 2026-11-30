import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { FakeBridge, FakePlatform, FakeObs } from "./testing/fakes.ts"
import { StreamSwitcher } from "./StreamSwitcher.ts"

const scene = (title: RegExp) => HtmlLocator.role("button", { name: title })
const onAir = (title: RegExp) => Locator.inside(scene(title), Locator.text("On air"))
const button = (name: string | RegExp) => HtmlLocator.role("button", { name })
const clock = HtmlLocator.role("timer")
const alert = HtmlLocator.role("alert")
const notice = HtmlLocator.role("status")

const mount = HtmlPlay.make(StreamSwitcher, { initialPinned: false })

const connected = Effect.gen(function*() {
  const play = yield* mount
  yield* play.expect(scene(/Me \+ Friend/)).toExist()
  return play
})

it.layer(Layer.mergeAll(TestHost.layer(), FakePlatform), { buildPerTest: true })("StreamSwitcher", (it) => {
  it.effect("authenticates with OBS and syncs its scenes on launch", () =>
    Effect.gen(function*() {
      const play = yield* connected
      yield* play.expect(Locator.text("OBS connected")).toExist()
      yield* play.expect(onAir(/Me \+ Friend/)).toExist()
      yield* play.expect(Locator.text("_Corner Cam")).toBeAbsent()
      const text = play.root.text()
      const order = ["Me + Friend", "Cams + Brave", "Cams + Ghostty + Brave", "Step Away (Muted)"].map((t) => text.indexOf(t))
      assert.deepStrictEqual(order, [...order].sort((a, b) => a - b))
      assert.isFalse(order.includes(-1))
    }))

  it.effect("offers to launch OBS and connects once it starts", () =>
    Effect.gen(function*() {
      const obs = yield* FakeObs
      obs.stop()
      const play = yield* mount
      const bridge = yield* FakeBridge
      yield* play.click(button("Launch OBS Studio"))
      assert.deepStrictEqual(bridge.state.opened, ["/Applications/OBS.app"])

      obs.start()
      yield* TestClock.adjust("1800 millis")
      yield* play.expect(button("Launch OBS Studio")).toBeAbsent()
      yield* play.expect(Locator.text("OBS connected")).toExist()
    }))

  it.effect("switches the program scene", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs
      yield* play.click(scene(/Cams \+ Brave/))
      assert.strictEqual(obs.snapshot.currentScene, "2 - Cams + Brave")
      yield* play.expect(onAir(/Cams \+ Brave/)).toExist()
      yield* play.expect(onAir(/Me \+ Friend/)).toBeAbsent()
    }))

  it.effect("locks the mic on Step Away and unlocks it on the way back", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs

      yield* play.click(scene(/Step Away/))
      yield* play.expect(button(/Mic off \(away\)/)).toBeDisabled()

      yield* play.click(scene(/Me \+ Friend/))
      yield* play.click(button(/Mic live/))
      yield* play.expect(button(/Mic muted/)).toExist()
      assert.isTrue(obs.snapshot.micMuted)
    }))

  it.effect("toggles app audio through OBS", () =>
    Effect.gen(function*() {
      const play = yield* connected
      yield* play.click(button(/App audio off/))
      yield* play.expect(button(/App audio on/)).toExist()
      assert.isFalse((yield* FakeObs).snapshot.desktopMuted)
    }))

  it.effect("drops an unconfirmed Go Live after 3.5 seconds", () =>
    Effect.gen(function*() {
      const play = yield* connected
      yield* play.click(button("Go Live"))
      yield* TestClock.adjust("3499 millis")
      yield* play.expect(button("Confirm Go Live?")).toExist()
      yield* TestClock.adjust("1 millis")
      yield* play.expect(button("Go Live")).toExist()
      assert.isFalse((yield* FakeObs).snapshot.streaming)
    }))

  it.effect("goes live on a confirmed click, counts the stream clock, and ends on a confirmed click", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs

      yield* play.click(button("Go Live"))
      yield* play.click(button("Confirm Go Live?"))
      assert.isTrue(obs.snapshot.streaming)
      yield* play.expect(clock).toHaveText("00:00:00")

      yield* TestClock.adjust("3 seconds")
      yield* play.expect(clock).toHaveText("00:00:03")

      yield* play.click(button("End Stream"))
      yield* play.click(button("Confirm End?"))
      assert.isFalse(obs.snapshot.streaming)
      yield* play.expect(button("Go Live")).toExist()
      yield* play.expect(clock).toHaveText("00:00:00")
    }))

  it.effect("ends the extra X stream with the main one and leaves the virtual camera on", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs
      yield* play.click(button("Go Live"))
      yield* play.click(button("Confirm Go Live?"))
      obs.sideOutputs.set("aitum_multi_output_X", true)

      yield* play.click(button("End Stream"))
      yield* play.click(button("Confirm End?"))
      assert.isFalse(obs.snapshot.streaming)
      assert.isFalse(obs.sideOutputs.get("aitum_multi_output_X"))
      assert.isTrue(obs.sideOutputs.get("virtualcam_output"))
      yield* play.expect(alert).toBeAbsent()
    }))

  it.effect("shows an OBS failure and clears it on the next click", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs

      obs.failNextCommand = "No source was found by the name of 2 - Cams + Brave"
      yield* play.click(scene(/Cams \+ Brave/))
      yield* play.expect(alert).toHaveText(/No source was found/)
      yield* play.expect(onAir(/Me \+ Friend/)).toExist()

      yield* play.click(scene(/Cams \+ Brave/))
      yield* play.expect(alert).toBeAbsent()
      yield* play.expect(onAir(/Cams \+ Brave/)).toExist()
    }))

  it.effect("relinks a capture whose window was closed and reopened", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs
      yield* play.expect(notice).toBeAbsent()

      obs.reopenWindow("Ghostty", 777)
      yield* TestClock.adjust("4 seconds")
      assert.strictEqual(obs.bound.get("Ghostty Terminal"), 777)
      assert.strictEqual(obs.bound.get("Brave Stream Browser"), 101)
      yield* play.expect(notice).toHaveText(/Relinked Ghostty Terminal/)

      yield* TestClock.adjust("6 seconds")
      yield* play.expect(notice).toBeAbsent()
    }))

  it.effect("relinks the emulator to its phone window, never its toolbar", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs

      obs.windows = obs.windows.map((w) => w.id === 105 ? { ...w, id: 205 } : w.id === 104 ? { ...w, id: 204 } : w)
      yield* TestClock.adjust("4 seconds")
      assert.strictEqual(obs.bound.get("Android Emulator"), 205)
      yield* play.expect(notice).toHaveText(/Relinked Android Emulator/)
    }))

  it.effect("relinks the camera when it comes back under a new device id", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs

      obs.reregisterCamera("Opal Composer", "opal-2")
      yield* TestClock.adjust("4 seconds")
      assert.strictEqual(obs.boundCamera, "opal-2")
      yield* play.expect(notice).toHaveText(/Relinked Opal Composer Camera/)
    }))

  it.effect("returns to the launch screen when OBS quits mid-stream and recovers when it's back", () =>
    Effect.gen(function*() {
      const play = yield* connected
      const obs = yield* FakeObs
      yield* play.click(button("Go Live"))
      yield* play.click(button("Confirm Go Live?"))

      obs.stop()
      yield* play.expect(button("Launch OBS Studio")).toExist()
      yield* play.expect(Locator.text("Waiting for OBS…")).toExist()

      obs.start()
      yield* TestClock.adjust("1800 millis")
      yield* play.expect(scene(/Me \+ Friend/)).toExist()
      yield* play.expect(button("Go Live")).toExist()
      yield* play.expect(clock).toHaveText("00:00:00")
    }))

  it.effect("pins through the native host and follows pin changes from it", () =>
    Effect.gen(function*() {
      const play = yield* mount
      const bridge = yield* FakeBridge

      yield* play.click(button(/Pin on top/))
      assert.strictEqual(bridge.state.pinToggles, 1)
      yield* play.expect(button(/Pinned/)).toExist()

      yield* bridge.hostSetsPin(false)
      yield* play.expect(button(/Pin on top/)).toExist()
    }))
})
