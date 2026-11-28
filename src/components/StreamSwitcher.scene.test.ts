import { Component } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import {
  OpenApp,
  StartStream,
  StreamSwitcherMessage,
  StreamSwitcherNoDeps,
  SwitchScene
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

describe("StreamSwitcher (HtmlScene)", () => {
  it.effect("shows Launch OBS when offline and switches scenes when connected", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(StreamSwitcherNoDeps, { initialPinned: true })

      s.click(HtmlLocator.role("button", { name: "Launch OBS Studio" }))
        .expectExact(OpenApp)
        .resolve(OpenApp, Component.noop)

      // Deliver synced snapshot via subscription
      s.subscription("obs-events", StreamSwitcherMessage.SyncedObs({ snapshot: sampleSnapshot }))

      // Helper scene `_Corner Cam` is filtered out of UI buttons
      s.expect(Locator.text("_Corner Cam")).toBeAbsent()

      // Clicking Brave + Cam issues SwitchScene
      s.click(HtmlLocator.role("button", { name: /Brave \+ Cam/ }))
        .expectExact(SwitchScene)
        .resolve(SwitchScene, StreamSwitcherMessage.SucceededObsCommand())

      // Switching to Step Away disables the Mic button
      s.subscription(
        "obs-events",
        StreamSwitcherMessage.ChangedProgramScene({ sceneName: "5 - Step Away (Muted)" })
      )
      s.expect(HtmlLocator.role("button", { name: /Mic Off \(Away\)/ })).toBeDisabled()

      // 2-click Go Live flow
      s.click(HtmlLocator.role("button", { name: "Go Live" }))
        .click(HtmlLocator.role("button", { name: "Confirm Go Live?" }))
        .expectExact(StartStream)
        .resolve(StartStream, StreamSwitcherMessage.SucceededObsCommand())

      assert.isTrue(true)
    }))
})
