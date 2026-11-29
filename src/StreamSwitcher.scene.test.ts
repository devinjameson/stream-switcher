import { offlineObsState } from "#domain/Obs"
import { Component } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { sampleObsState } from "./testing/fakes.ts"
import { OpenApp, StartStream, StreamSwitcherNoDeps, SwitchScene } from "./StreamSwitcher.ts"

const button = (name: string | RegExp) => HtmlLocator.role("button", { name })

const connected = Effect.gen(function*() {
  const s = yield* HtmlScene.make(StreamSwitcherNoDeps, { initialPinned: true })
  s.loaded("obs", sampleObsState)
  return s
})

describe("StreamSwitcher (HtmlScene)", () => {
  it.effect("launches OBS from the offline screen", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.loaded("obs", offlineObsState)
      s.click(button("Launch OBS Studio"))
        .expectExact(OpenApp)
        .resolve(OpenApp, Component.noop)
    }))

  it.effect("hides helper scenes and switches on click", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.expect(Locator.text("_Corner Cam")).toBeAbsent()
      s.click(button(/Cams \+ Brave/))
        .expectExact(SwitchScene)
        .resolve(SwitchScene, Component.noop)
    }))

  it.effect("disables the mic toggle on Step Away", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.loaded("obs", { ...sampleObsState, currentScene: "5 - Step Away (Muted)" })
      s.expect(button(/Mic off \(away\)/)).toBeDisabled()
    }))

  it.effect("needs a confirming second click to go live", () =>
    Effect.gen(function*() {
      const s = yield* connected
      s.click(button("Go Live"))
        .click(button("Confirm Go Live?"))
        .expectExact(StartStream)
        .resolve(StartStream, Component.noop)
    }))
})
