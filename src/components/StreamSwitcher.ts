import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui"
import { Button } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema, Stream } from "effect"
import {
  DESKTOP_AUDIO_INPUT,
  ObsEvent,
  ObsScene,
  ObsSnapshot,
  STREAM_MIC_INPUT,
  describeScene,
  formatStreamClock,
  isAwayScene
} from "../domain/Obs.ts"
import { NativeBridge } from "../services/NativeBridge.ts"
import { ObsClient } from "../services/ObsClient.ts"

export const StreamSwitcherProps = Schema.Struct({
  initialPinned: Schema.Boolean
})
export type StreamSwitcherProps = typeof StreamSwitcherProps.Type

export const StreamSwitcherModel = Schema.Struct({
  connected: Schema.Boolean,
  pinned: Schema.Boolean,
  scenes: Schema.Array(ObsScene),
  currentScene: Schema.String,
  micMuted: Schema.Boolean,
  desktopMuted: Schema.Boolean,
  streaming: Schema.Boolean,
  streamSeconds: Schema.Number,
  confirmingStream: Schema.Boolean,
  error: Schema.NullOr(Schema.String)
})
export type StreamSwitcherModel = typeof StreamSwitcherModel.Type

export const StreamSwitcherMessage = UiSchema.TaggedEnum({
  ConnectedObs: {},
  DisconnectedObs: {},
  SyncedObs: { snapshot: ObsSnapshot },
  ChangedProgramScene: { sceneName: Schema.String },
  ChangedInputMute: { inputName: Schema.String, muted: Schema.Boolean },
  ChangedStreamState: { active: Schema.Boolean },
  ChangedPinState: { pinned: Schema.Boolean },
  TickedStreamClock: {},
  ExpiredStreamConfirm: {},
  ClickedScene: { sceneName: Schema.String },
  ClickedMicToggle: {},
  ClickedDesktopAudioToggle: {},
  ClickedStreamToggle: {},
  ClickedPinToggle: {},
  ClickedOpenApp: { path: Schema.String },
  SucceededObsCommand: {},
  FailedObsCommand: { reason: Schema.String }
})
export type StreamSwitcherMessage = typeof StreamSwitcherMessage.Type

export class SwitchScene extends Command.Service<SwitchScene>()(
  "switcher/SwitchScene",
  {
    args: { sceneName: Schema.String },
    success: StreamSwitcherMessage,
    mode: "switch"
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const obs = yield* ObsClient
      return ({ sceneName }) =>
        obs.setScene(sceneName).pipe(
          Effect.match({
            onSuccess: () => StreamSwitcherMessage.SucceededObsCommand(),
            onFailure: (err) => StreamSwitcherMessage.FailedObsCommand({ reason: err.reason })
          })
        )
    })
  )
}

export class ToggleInputMute extends Command.Service<ToggleInputMute>()(
  "switcher/ToggleInputMute",
  {
    args: { inputName: Schema.String },
    success: StreamSwitcherMessage,
    mode: "queue"
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const obs = yield* ObsClient
      return ({ inputName }) =>
        obs.toggleInputMute(inputName).pipe(
          Effect.match({
            onSuccess: () => StreamSwitcherMessage.SucceededObsCommand(),
            onFailure: (err) => StreamSwitcherMessage.FailedObsCommand({ reason: err.reason })
          })
        )
    })
  )
}

export class StartStream extends Command.Service<StartStream>()(
  "switcher/StartStream",
  {
    args: {},
    success: StreamSwitcherMessage,
    mode: "queue"
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const obs = yield* ObsClient
      return () =>
        obs.startStream.pipe(
          Effect.match({
            onSuccess: () => StreamSwitcherMessage.SucceededObsCommand(),
            onFailure: (err) => StreamSwitcherMessage.FailedObsCommand({ reason: err.reason })
          })
        )
    })
  )
}

export class StopStream extends Command.Service<StopStream>()(
  "switcher/StopStream",
  {
    args: {},
    success: StreamSwitcherMessage,
    mode: "queue"
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const obs = yield* ObsClient
      return () =>
        obs.stopStream.pipe(
          Effect.match({
            onSuccess: () => StreamSwitcherMessage.SucceededObsCommand(),
            onFailure: (err) => StreamSwitcherMessage.FailedObsCommand({ reason: err.reason })
          })
        )
    })
  )
}

export class TogglePin extends Command.Service<TogglePin>()(
  "switcher/TogglePin",
  {
    args: {},
    success: Component.Noop
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* NativeBridge
      return () => bridge.togglePin.pipe(Effect.as(Component.noop))
    })
  )
}

export class OpenApp extends Command.Service<OpenApp>()(
  "switcher/OpenApp",
  {
    args: { path: Schema.String },
    success: Component.Noop
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* NativeBridge
      return ({ path }) => bridge.openApp(path).pipe(Effect.as(Component.noop))
    })
  )
}

const obsEventToMessage = (event: ObsEvent): StreamSwitcherMessage =>
  ObsEvent.match(event, {
    Connected: () => StreamSwitcherMessage.ConnectedObs(),
    Disconnected: () => StreamSwitcherMessage.DisconnectedObs(),
    Synced: ({ snapshot }) => StreamSwitcherMessage.SyncedObs({ snapshot }),
    ProgramSceneChanged: ({ sceneName }) => StreamSwitcherMessage.ChangedProgramScene({ sceneName }),
    InputMuteChanged: ({ inputName, muted }) => StreamSwitcherMessage.ChangedInputMute({ inputName, muted }),
    StreamStateChanged: ({ active }) => StreamSwitcherMessage.ChangedStreamState({ active })
  })

const StreamSwitcherDef = Html.component({
  name: "StreamSwitcher",
  props: StreamSwitcherProps,
  model: StreamSwitcherModel,
  message: StreamSwitcherMessage
})

const sceneRow = StreamSwitcherDef.fragment((h, scene: ObsScene, currentScene: string) => {
  const meta = describeScene(scene.sceneName)
  const isActive = scene.sceneName === currentScene
  const tagText = isActive ? (meta.isAway ? "PAUSED" : "ON AIR") : "SWITCH"

  return Button(h, {
    onPress: StreamSwitcherMessage.ClickedScene({ sceneName: scene.sceneName })
  })
    .class("scene-btn", isActive && "active", meta.isAway && "away")
    .attr("aria-pressed", String(isActive))
    .children(
      h.div.class("scene-left").children(
        h.div.class("scene-icon").children(meta.icon),
        h.div.children(
          h.div.class("scene-title").children(meta.title),
          h.div.class("scene-sub").children(meta.subtitle)
        )
      ),
      h.div.class("live-tag").children(tagText)
    )
})

const streamSwitcherView = StreamSwitcherDef.view((h, model) => {
  const visibleScenes = model.scenes.filter((scene) => !scene.sceneName.startsWith("_"))
  const inAwayScene = isAwayScene(model.currentScene)

  const micLabel = inAwayScene
    ? "🔒 Mic Off (Away)"
    : model.micMuted
    ? "🔇 Mic Muted"
    : "🎙 Mic Live"

  const micHint = inAwayScene
    ? "Scene Muted"
    : model.micMuted
    ? "Click to Unmute"
    : "Click to Mute"

  const streamButtonLabel = model.confirmingStream
    ? (model.streaming ? "Confirm End?" : "Confirm Go Live?")
    : (model.streaming ? "End Stream" : "Go Live")

  return h.div.class("app-shell").children(
    h.div.class("topbar").children(
      h.div.class("conn-pill", model.connected && "connected").children(
        h.span.class("dot"),
        h.span(model.connected ? "OBS Connected" : "Waiting for OBS…")
      ),
      Button(h, { onPress: StreamSwitcherMessage.ClickedPinToggle() })
        .class("pin-btn", model.pinned && "active")
        .children(model.pinned ? "📌 Pinned on Top" : "📌 Pin on Top")
    ),
    !model.connected
      ? h.div.class("offline-box").children(
        h.h2("OBS Studio isn’t running"),
        h.p("Open OBS on this non-streaming display and your clickable scene buttons will light up automatically."),
        Button(h, {
          onPress: StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/OBS.app" })
        })
          .class("primary-btn")
          .children("Launch OBS Studio")
      )
      : h.div.class("deck").children(
        h.div.class("section-header").children(
          h.div.class("section-label").children("Click to Switch Live View"),
          h.div.class("effect-badge").children("Effect UI")
        ),
        model.error !== null &&
          h.div.class("error-banner").attr("role", "alert").children(model.error),
        h.div.class("scenes-grid").children(
          ...visibleScenes.map((scene) => sceneRow(h, scene, model.currentScene))
        ),
        h.div.class("audio-row").children(
          Button(h, {
            props: { disabled: inAwayScene },
            onPress: StreamSwitcherMessage.ClickedMicToggle()
          })
            .class("audio-btn", inAwayScene || model.micMuted ? "mic-muted" : "mic-live")
            .children(
              h.span(micLabel),
              h.span.class("audio-hint").children(micHint)
            ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedDesktopAudioToggle() })
            .class("audio-btn", !model.desktopMuted && "desk-on")
            .children(
              h.span(model.desktopMuted ? "🔕 App Audio Off" : "🔊 App Audio On")
            )
        ),
        h.div.class("stream-bar", model.streaming && "streaming").children(
          h.div.class("stream-state").children(
            model.streaming ? `🔴 LIVE · ${formatStreamClock(model.streamSeconds)}` : "● OFFLINE"
          ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedStreamToggle() })
            .class("stream-toggle", model.confirmingStream && "confirm")
            .children(streamButtonLabel)
        )
      ),
    h.div.class("quick-row").children(
      Button(h, {
        onPress: StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/OBS.app" })
      })
        .class("quick-btn")
        .children("Open OBS"),
      Button(h, {
        onPress: StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/Social Stream.app" })
      })
        .class("quick-btn")
        .children("Open Chat"),
      Button(h, {
        onPress: StreamSwitcherMessage.ClickedOpenApp({ path: "/Applications/Brave Browser.app" })
      })
        .class("quick-btn")
        .children("Open Brave")
    )
  )
})

export const StreamSwitcherNoDeps = StreamSwitcherDef.make({
  init: ($) => ({
    connected: false,
    pinned: $.props.initialPinned,
    scenes: [],
    currentScene: "",
    micMuted: false,
    desktopMuted: true,
    streaming: false,
    streamSeconds: 0,
    confirmingStream: false,
    error: null
  }),
  update: {
    ConnectedObs: ($) => $.evolve({ connected: true, error: null }),
    DisconnectedObs: ($) =>
      $.evolve({
        connected: false,
        streaming: false,
        streamSeconds: 0,
        confirmingStream: false
      }),
    SyncedObs: ($, { snapshot }) =>
      $.evolve({
        connected: true,
        scenes: snapshot.scenes,
        currentScene: snapshot.currentScene,
        micMuted: snapshot.micMuted,
        desktopMuted: snapshot.desktopMuted,
        streaming: snapshot.streaming,
        streamSeconds: snapshot.streamSeconds,
        error: null
      }),
    ChangedProgramScene: ($, { sceneName }) => $.evolve({ currentScene: sceneName }),
    ChangedInputMute: ($, { inputName, muted }) =>
      inputName === STREAM_MIC_INPUT
        ? $.evolve({ micMuted: muted })
        : inputName === DESKTOP_AUDIO_INPUT
        ? $.evolve({ desktopMuted: muted })
        : $.model,
    ChangedStreamState: ($, { active }) =>
      $.evolve({
        streaming: active,
        streamSeconds: active ? $.model.streamSeconds : 0,
        confirmingStream: false
      }),
    ChangedPinState: ($, { pinned }) => $.evolve({ pinned }),
    TickedStreamClock: ($) =>
      $.model.streaming
        ? $.evolve({ streamSeconds: (seconds) => seconds + 1 })
        : $.model,
    ExpiredStreamConfirm: ($) => $.evolve({ confirmingStream: false }),
    ClickedScene: ($, { sceneName }) =>
      $.evolve({ error: null }).run(SwitchScene.make({ sceneName })),
    ClickedMicToggle: ($) =>
      isAwayScene($.model.currentScene)
        ? $.model
        : $.evolve({ error: null }).run(ToggleInputMute.make({ inputName: STREAM_MIC_INPUT })),
    ClickedDesktopAudioToggle: ($) =>
      $.evolve({ error: null }).run(ToggleInputMute.make({ inputName: DESKTOP_AUDIO_INPUT })),
    ClickedStreamToggle: ($) =>
      !$.model.confirmingStream
        ? $.evolve({ confirmingStream: true })
        : $.evolve({ confirmingStream: false, error: null }).run(
          $.model.streaming ? StopStream.make() : StartStream.make()
        ),
    ClickedPinToggle: ($) => $.evolve({ pinned: (pinned) => !pinned }).run(TogglePin.make()),
    ClickedOpenApp: ($, { path }) => $.run(OpenApp.make({ path })),
    SucceededObsCommand: ($) => $.evolve({ error: null }),
    FailedObsCommand: ($, { reason }) => $.evolve({ error: reason })
  },
  subscriptions: ({ model }) => [
    Subscription.make(
      "obs-events",
      Stream.unwrap(
        Effect.gen(function*() {
          const obs = yield* ObsClient
          return obs.events
        })
      ).pipe(Stream.map(obsEventToMessage))
    ),
    Subscription.make(
      "pin-changes",
      Stream.unwrap(
        Effect.gen(function*() {
          const bridge = yield* NativeBridge
          return bridge.pinChanges
        })
      ).pipe(Stream.map((pinned) => StreamSwitcherMessage.ChangedPinState({ pinned })))
    ),
    model.connected &&
      model.streaming &&
      Subscription.make(
        "stream-clock",
        Stream.tick("1 second").pipe(Stream.as(StreamSwitcherMessage.TickedStreamClock()))
      ),
    model.confirmingStream &&
      Subscription.make(
        "confirm-stream-timeout",
        Stream.fromEffect(
          Effect.as(Effect.sleep("3500 millis"), StreamSwitcherMessage.ExpiredStreamConfirm())
        )
      )
  ],
  head: ({ model }) => [
    Head.title(model.streaming ? "Stream Switcher · LIVE" : "Stream Switcher")
  ],
  view: streamSwitcherView
})

export const StreamSwitcher = StreamSwitcherNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SwitchScene.layer,
      ToggleInputMute.layer,
      StartStream.layer,
      StopStream.layer,
      TogglePin.layer,
      OpenApp.layer
    )
  )
)
