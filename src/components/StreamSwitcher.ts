import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui"
import { Button } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import {
  DESKTOP_AUDIO_INPUT,
  ObsEvent,
  ObsScene,
  ObsSnapshot,
  STREAM_MIC_INPUT,
  WINDOW_CAPTURE_SOURCES,
  describeScene,
  formatStreamClock,
  isAwayScene,
  pickReplacementWindow
} from "#domain/Obs"
import { Effect, Layer, Schema, Stream } from "effect"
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
  error: Schema.NullOr(Schema.String),
  notice: Schema.NullOr(Schema.String)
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
  TickedWindowWatch: {},
  ExpiredStreamConfirm: {},
  ExpiredNotice: {},
  ClickedScene: { sceneName: Schema.String },
  ClickedMicToggle: {},
  ClickedDesktopAudioToggle: {},
  ClickedStreamToggle: {},
  ClickedPinToggle: {},
  ClickedLaunchObs: {},
  ClickedOpenObs: {},
  ClickedOpenChat: {},
  ClickedOpenBrave: {},
  CompletedRebindWindows: { reboundInputs: Schema.Array(Schema.String) },
  FailedSwitchScene: { reason: Schema.String },
  FailedToggleInputMute: { reason: Schema.String },
  FailedStartStream: { reason: Schema.String },
  FailedStopStream: { reason: Schema.String }
})
export type StreamSwitcherMessage = typeof StreamSwitcherMessage.Type

const SilentOrMessage = Schema.Union([StreamSwitcherMessage, Component.Noop])

export class SwitchScene extends Command.Service<SwitchScene>()(
  "switcher/SwitchScene",
  { args: { sceneName: Schema.String }, success: SilentOrMessage, mode: "switch" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => ({ sceneName }) =>
      obs.setScene(sceneName).pipe(
        Effect.match({
          onSuccess: () => Component.noop,
          onFailure: ({ reason }) => StreamSwitcherMessage.FailedSwitchScene({ reason })
        })
      )
    )
  )
}

export class ToggleInputMute extends Command.Service<ToggleInputMute>()(
  "switcher/ToggleInputMute",
  { args: { inputName: Schema.String }, success: SilentOrMessage, mode: "queue" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => ({ inputName }) =>
      obs.toggleInputMute(inputName).pipe(
        Effect.match({
          onSuccess: () => Component.noop,
          onFailure: ({ reason }) => StreamSwitcherMessage.FailedToggleInputMute({ reason })
        })
      )
    )
  )
}

export class StartStream extends Command.Service<StartStream>()(
  "switcher/StartStream",
  { args: {}, success: SilentOrMessage, mode: "queue" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => () =>
      obs.startStream.pipe(
        Effect.match({
          onSuccess: () => Component.noop,
          onFailure: ({ reason }) => StreamSwitcherMessage.FailedStartStream({ reason })
        })
      )
    )
  )
}

export class StopStream extends Command.Service<StopStream>()(
  "switcher/StopStream",
  { args: {}, success: SilentOrMessage, mode: "queue" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => () =>
      obs.stopStream.pipe(
        Effect.match({
          onSuccess: () => Component.noop,
          onFailure: ({ reason }) => StreamSwitcherMessage.FailedStopStream({ reason })
        })
      )
    )
  )
}

export class RebindWindows extends Command.Service<RebindWindows>()(
  "switcher/RebindWindows",
  { args: {}, success: StreamSwitcherMessage, mode: "switch" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => () =>
      Effect.forEach(WINDOW_CAPTURE_SOURCES, ({ inputName, appName }) =>
        obs.windowBinding(inputName).pipe(
          Effect.flatMap((binding) => {
            const windowId = pickReplacementWindow(binding, appName)
            return windowId === null
              ? Effect.succeed([])
              : Effect.as(obs.bindWindow(inputName, windowId), [inputName])
          }),
          Effect.orElseSucceed((): ReadonlyArray<string> => [])
        )).pipe(
          Effect.map((rebound) => StreamSwitcherMessage.CompletedRebindWindows({ reboundInputs: rebound.flat() }))
        )
    )
  )
}

export class TogglePin extends Command.Service<TogglePin>()(
  "switcher/TogglePin",
  { args: {}, success: Component.Noop }
) {
  static readonly layer = this.toLayer(
    NativeBridge.useSync((bridge) => () => Effect.as(bridge.togglePin, Component.noop))
  )
}

export class OpenApp extends Command.Service<OpenApp>()(
  "switcher/OpenApp",
  { args: { path: Schema.String }, success: Component.Noop }
) {
  static readonly layer = this.toLayer(
    NativeBridge.useSync((bridge) => ({ path }) => Effect.as(bridge.openApp(path), Component.noop))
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

const APP_PATHS = {
  obs: "/Applications/OBS.app",
  chat: "/Applications/Social Stream.app",
  brave: "/Applications/Brave Browser.app"
} as const

const StreamSwitcherDef = Html.component({
  name: "StreamSwitcher",
  props: StreamSwitcherProps,
  model: StreamSwitcherModel,
  message: StreamSwitcherMessage
})

const icon = StreamSwitcherDef.fragment((h, name: string) =>
  h.span.class("icon", `icon-${name}`).attr("aria-hidden", "true")
)

const sceneRow = StreamSwitcherDef.fragment((h, scene: ObsScene, currentScene: string) => {
  const meta = describeScene(scene.sceneName)
  const isActive = scene.sceneName === currentScene

  return Button(h, {
    onPress: StreamSwitcherMessage.ClickedScene({ sceneName: scene.sceneName })
  })
    .class("scene-row", isActive && "active", meta.isAway && "away")
    .attr("aria-pressed", String(isActive))
    .children(
      h.span.class("scene-icon").children(icon(h, meta.icon)),
      h.span.class("scene-text").children(
        h.span.class("scene-title").children(meta.title),
        h.span.class("scene-sub").children(meta.subtitle)
      ),
      h.span.class("scene-tag").children(isActive ? (meta.isAway ? "Paused" : "On air") : "Switch")
    )
})

const streamSwitcherView = StreamSwitcherDef.view((h, model) => {
  const visibleScenes = model.scenes.filter((scene) => !scene.sceneName.startsWith("_"))
  const inAwayScene = isAwayScene(model.currentScene)
  const micOff = inAwayScene || model.micMuted

  const streamButtonLabel = model.confirmingStream
    ? (model.streaming ? "Confirm End?" : "Confirm Go Live?")
    : (model.streaming ? "End Stream" : "Go Live")

  return h.div.class("app-shell").children(
    h.div.class("titlebar").children(
      h.span.class("eyebrow").children("Stream Switcher"),
      h.span.class("conn", model.connected && "connected").children(
        h.span.class("dot"),
        model.connected ? "OBS connected" : "Waiting for OBS…"
      )
    ),
    !model.connected
      ? h.div.class("offline").children(
        h.span.class("eyebrow").children("Offline"),
        h.h2("OBS Studio isn’t running"),
        h.p("Open OBS and the scene list lights up on its own."),
        Button(h, { onPress: StreamSwitcherMessage.ClickedLaunchObs() })
          .class("btn", "btn-primary")
          .children("Launch OBS Studio")
      )
      : h.div.class("deck").children(
        h.div.class("masthead", model.streaming && "live").children(
          h.div.class("on-air").children(
            h.span.class("eyebrow", "on-air-label").children(model.streaming ? "Live" : "Offline"),
            h.span.class("clock").attr("role", "timer").children(formatStreamClock(model.streamSeconds))
          ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedStreamToggle() })
            .class(
              "btn",
              model.confirmingStream ? "btn-danger" : model.streaming ? "btn-outline-danger" : "btn-primary"
            )
            .children(streamButtonLabel)
        ),
        model.error !== null &&
          h.div.class("banner", "banner-error").attr("role", "alert").children(model.error),
        model.notice !== null &&
          h.div.class("banner").attr("role", "status").children(model.notice),
        h.div.class("section-head").children(
          h.span.class("eyebrow").children("Scenes"),
          h.span.class("eyebrow", "count").children(String(visibleScenes.length).padStart(2, "0"))
        ),
        h.div.class("scene-list").children(
          ...visibleScenes.map((scene) => sceneRow(h, scene, model.currentScene))
        ),
        h.div.class("section-head").children(h.span.class("eyebrow").children("Audio")),
        h.div.class("audio-row").children(
          Button(h, {
            props: { disabled: inAwayScene },
            onPress: StreamSwitcherMessage.ClickedMicToggle()
          })
            .class("toggle", micOff ? "off" : "on")
            .children(
              icon(h, micOff ? "mic-off" : "mic"),
              h.span.class("toggle-label").children(
                inAwayScene ? "Mic off (away)" : model.micMuted ? "Mic muted" : "Mic live"
              )
            ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedDesktopAudioToggle() })
            .class("toggle", model.desktopMuted ? "off" : "on")
            .children(
              icon(h, model.desktopMuted ? "volume-off" : "volume"),
              h.span.class("toggle-label").children(model.desktopMuted ? "App audio off" : "App audio on")
            )
        )
      ),
    h.div.class("footer").children(
      h.div.class("links").children(
        Button(h, { onPress: StreamSwitcherMessage.ClickedOpenObs() })
          .class("link")
          .children("Open OBS"),
        Button(h, { onPress: StreamSwitcherMessage.ClickedOpenChat() })
          .class("link")
          .children("Open Chat"),
        Button(h, { onPress: StreamSwitcherMessage.ClickedOpenBrave() })
          .class("link")
          .children("Open Brave")
      ),
      Button(h, { onPress: StreamSwitcherMessage.ClickedPinToggle() })
        .class("link", "pin", model.pinned && "active")
        .attr("aria-pressed", String(model.pinned))
        .children(icon(h, "pin"), model.pinned ? "Pinned" : "Pin on top")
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
    error: null,
    notice: null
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
    TickedWindowWatch: ($) => $.run(RebindWindows.make()),
    ExpiredStreamConfirm: ($) => $.evolve({ confirmingStream: false }),
    ExpiredNotice: ($) => $.evolve({ notice: null }),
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
    ClickedLaunchObs: ($) => $.run(OpenApp.make({ path: APP_PATHS.obs })),
    ClickedOpenObs: ($) => $.run(OpenApp.make({ path: APP_PATHS.obs })),
    ClickedOpenChat: ($) => $.run(OpenApp.make({ path: APP_PATHS.chat })),
    ClickedOpenBrave: ($) => $.run(OpenApp.make({ path: APP_PATHS.brave })),
    CompletedRebindWindows: ($, { reboundInputs }) =>
      reboundInputs.length === 0
        ? $.model
        : $.evolve({ notice: `Relinked ${reboundInputs.join(", ")} to its open window` }),
    FailedSwitchScene: ($, { reason }) => $.evolve({ error: reason }),
    FailedToggleInputMute: ($, { reason }) => $.evolve({ error: reason }),
    FailedStartStream: ($, { reason }) => $.evolve({ error: reason }),
    FailedStopStream: ($, { reason }) => $.evolve({ error: reason })
  },
  subscriptions: ({ model }) => [
    Subscription.make(
      "obs-events",
      Stream.unwrap(ObsClient.useSync((obs) => obs.events)).pipe(Stream.map(obsEventToMessage))
    ),
    Subscription.make(
      "pin-changes",
      Stream.unwrap(NativeBridge.useSync((bridge) => bridge.pinChanges)).pipe(
        Stream.map((pinned) => StreamSwitcherMessage.ChangedPinState({ pinned }))
      )
    ),
    model.connected &&
      Subscription.make(
        "window-watch",
        Stream.tick("4 seconds").pipe(Stream.as(StreamSwitcherMessage.TickedWindowWatch()))
      ),
    model.connected &&
      model.streaming &&
      Subscription.make(
        "stream-clock",
        Stream.tick("1 second").pipe(Stream.drop(1), Stream.as(StreamSwitcherMessage.TickedStreamClock()))
      ),
    model.confirmingStream &&
      Subscription.make(
        "confirm-stream-timeout",
        Stream.fromEffect(
          Effect.as(Effect.sleep("3500 millis"), StreamSwitcherMessage.ExpiredStreamConfirm())
        )
      ),
    model.notice !== null &&
      Subscription.make(
        "notice-timeout",
        Stream.fromEffect(Effect.as(Effect.sleep("6 seconds"), StreamSwitcherMessage.ExpiredNotice()))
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
      RebindWindows.layer,
      TogglePin.layer,
      OpenApp.layer
    ).pipe(Layer.provideMerge(ObsClient.layer))
  )
)
