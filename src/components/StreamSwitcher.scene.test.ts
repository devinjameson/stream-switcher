import { Component } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { sampleSnapshot } from "../testing/fakes.ts"
import { OpenApp, StartStream, StreamSwitcherMessage, StreamSwitcherNoDeps, SwitchScene } from "./StreamSwitcher.ts"

const button = (name: string | RegExp) => HtmlLocator.role("button", { name })

const synced = Effect.gen(function*() {
  const s = yield* HtmlScene.make(StreamSwitcherNoDeps, { initialPinned: true })
  s.subscription("obs-events", StreamSwitcherMessage.SyncedObs({ snapshot: sampleSnapshot }))
  return s
})

describe("StreamSwitcher (HtmlScene)", () => {
  it.effect("launches OBS from the offline screen", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(StreamSwitcherNoDeps, { initialPinned: true })
      s.click(button("Launch OBS Studio"))
        .expectExact(OpenApp)
        .resolve(OpenApp, Component.noop)
    }))

  it.effect("hides helper scenes and switches on click", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.expect(Locator.text("_Corner Cam")).toBeAbsent()
      s.click(button(/Brave \+ Cam/))
        .expectExact(SwitchScene)
        .resolve(SwitchScene, StreamSwitcherMessage.SucceededObsCommand())
    }))

  it.effect("disables the mic toggle on Step Away", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.subscription("obs-events", StreamSwitcherMessage.ChangedProgramScene({ sceneName: "5 - Step Away (Muted)" }))
      s.expect(button(/Mic off \(away\)/)).toBeDisabled()
    }))

  it.effect("needs a confirming second click to go live", () =>
    Effect.gen(function*() {
      const s = yield* synced
      s.click(button("Go Live"))
        .click(button("Confirm Go Live?"))
        .expectExact(StartStream)
        .resolve(StartStream, StreamSwitcherMessage.SucceededObsCommand())
    }))
})
