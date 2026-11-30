import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui"
import { Button } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import {
  CAMERA_INPUT,
  DESKTOP_AUDIO_INPUT,
  describeScene,
  formatStreamClock,
  isAwayScene,
  type ObsScene,
  type ObsState,
  offlineObsState,
  pickReplacementCamera,
  pickReplacementWindow,
  STREAM_MIC_INPUT,
  streamSecondsAt,
  WINDOW_CAPTURE_SOURCES
} from "#domain/Obs"
import { GetObsState } from "#queries/GetObsState"
import { Clock, Effect, Layer, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { NativeBridge } from "./host/services/NativeBridge.ts"
import { ObsClient } from "./obs/services/ObsClient.ts"

export const StreamSwitcherProps = Schema.Struct({
  initialPinned: Schema.Boolean
})
export type StreamSwitcherProps = typeof StreamSwitcherProps.Type

export const StreamAction = Schema.Literals(["GoLive", "End"])
export type StreamAction = typeof StreamAction.Type

export const StreamSwitcherModel = Schema.Struct({
  pinned: Schema.Boolean,
  confirming: Schema.NullOr(StreamAction),
  now: Schema.Number,
  error: Schema.NullOr(Schema.String),
  notice: Schema.NullOr(Schema.String)
})
export type StreamSwitcherModel = typeof StreamSwitcherModel.Type

export const StreamSwitcherMessage = UiSchema.TaggedEnum({
  ChangedPinState: { pinned: Schema.Boolean },
  TickedStreamClock: { now: Schema.Number },
  TickedCaptureWatch: {},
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
  CompletedRelinkCaptures: { relinkedInputs: Schema.Array(Schema.String) },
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

export class RelinkCaptures extends Command.Service<RelinkCaptures>()(
  "switcher/RelinkCaptures",
  { args: {}, success: StreamSwitcherMessage, mode: "switch" }
) {
  static readonly layer = this.toLayer(
    ObsClient.useSync((obs) => () => {
      const windows = Effect.forEach(WINDOW_CAPTURE_SOURCES, ({ inputName, appName, title }) =>
        obs.windowBinding(inputName).pipe(
          Effect.flatMap((binding) => {
            const windowId = pickReplacementWindow(binding, appName, title)
            return windowId === null
              ? Effect.succeed([])
              : Effect.as(obs.bindWindow(inputName, windowId), [inputName])
          }),
          Effect.orElseSucceed((): ReadonlyArray<string> => [])
        ))
      const camera = obs.cameraBinding(CAMERA_INPUT).pipe(
        Effect.flatMap((binding) => {
          const deviceId = pickReplacementCamera(binding)
          return deviceId === null
            ? Effect.succeed([])
            : Effect.as(obs.bindCamera(CAMERA_INPUT, deviceId), [CAMERA_INPUT])
        }),
        Effect.orElseSucceed((): ReadonlyArray<string> => [])
      )
      return Effect.all([windows, camera]).pipe(
        Effect.map(([relinkedWindows, relinkedCamera]) =>
          StreamSwitcherMessage.CompletedRelinkCaptures({
            relinkedInputs: [...relinkedWindows.flat(), ...relinkedCamera]
          })
        )
      )
    })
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

const obsStateOf = (result: AsyncResult.AsyncResult<ObsState>): ObsState =>
  AsyncResult.isSuccess(result) ? result.value : offlineObsState

const streamActionOf = (obs: ObsState): StreamAction => obs.streamStartedAt === null ? "GoLive" : "End"

const APP_PATHS = {
  obs: "/Applications/OBS.app",
  chat: "/Applications/Social Stream.app",
  brave: "/Applications/Brave Browser.app"
} as const

const StreamSwitcherDef = Html.component({
  name: "StreamSwitcher",
  props: StreamSwitcherProps,
  model: StreamSwitcherModel,
  message: StreamSwitcherMessage,
  queries: { obs: { query: GetObsState, args: () => ({}) } }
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
  const obs = obsStateOf(h.queries.obs)
  const visibleScenes = obs.scenes.filter((scene) => !scene.sceneName.startsWith("_"))
  const inAwayScene = isAwayScene(obs.currentScene)
  const micOff = inAwayScene || obs.micMuted
  const live = obs.streamStartedAt !== null
  const confirming = model.confirming === streamActionOf(obs)

  const streamButtonLabel = confirming
    ? (live ? "Confirm End?" : "Confirm Go Live?")
    : (live ? "End Stream" : "Go Live")

  return h.div.class("app-shell").children(
    h.div.class("titlebar").children(
      h.span.class("eyebrow").children("Stream Switcher"),
      h.span.class("conn", obs.connected && "connected").children(
        h.span.class("dot"),
        obs.connected ? "OBS connected" : "Waiting for OBS…"
      )
    ),
    !obs.connected
      ? h.div.class("offline").children(
        h.span.class("eyebrow").children("Offline"),
        h.h2("OBS Studio isn’t running"),
        h.p("Open OBS and the scene list lights up on its own."),
        Button(h, { onPress: StreamSwitcherMessage.ClickedLaunchObs() })
          .class("btn", "btn-primary")
          .children("Launch OBS Studio")
      )
      : h.div.class("deck").children(
        h.div.class("masthead", live && "live").children(
          h.div.class("on-air").children(
            h.span.class("eyebrow", "on-air-label").children(live ? "Live" : "Offline"),
            h.span.class("clock").attr("role", "timer").children(
              formatStreamClock(streamSecondsAt(obs, model.now))
            )
          ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedStreamToggle() })
            .class("btn", confirming ? "btn-danger" : live ? "btn-outline-danger" : "btn-primary")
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
          ...visibleScenes.map((scene) => sceneRow(h, scene, obs.currentScene))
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
                inAwayScene ? "Mic off (away)" : obs.micMuted ? "Mic muted" : "Mic live"
              )
            ),
          Button(h, { onPress: StreamSwitcherMessage.ClickedDesktopAudioToggle() })
            .class("toggle", obs.desktopMuted ? "off" : "on")
            .children(
              icon(h, obs.desktopMuted ? "volume-off" : "volume"),
              h.span.class("toggle-label").children(obs.desktopMuted ? "App audio off" : "App audio on")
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
    pinned: $.props.initialPinned,
    confirming: null,
    now: 0,
    error: null,
    notice: null
  }),
  update: {
    ChangedPinState: ($, { pinned }) => $.evolve({ pinned }),
    TickedStreamClock: ($, { now }) => $.evolve({ now }),
    TickedCaptureWatch: ($) => $.run(RelinkCaptures.make()),
    ExpiredStreamConfirm: ($) => $.evolve({ confirming: null }),
    ExpiredNotice: ($) => $.evolve({ notice: null }),
    ClickedScene: ($, { sceneName }) =>
      $.evolve({ error: null }).run(SwitchScene.make({ sceneName })),
    ClickedMicToggle: ($) =>
      isAwayScene(obsStateOf($.queries.obs).currentScene)
        ? $.model
        : $.evolve({ error: null }).run(ToggleInputMute.make({ inputName: STREAM_MIC_INPUT })),
    ClickedDesktopAudioToggle: ($) =>
      $.evolve({ error: null }).run(ToggleInputMute.make({ inputName: DESKTOP_AUDIO_INPUT })),
    ClickedStreamToggle: ($) => {
      const action = streamActionOf(obsStateOf($.queries.obs))
      return $.model.confirming !== action
        ? $.evolve({ confirming: action })
        : $.evolve({ confirming: null, error: null }).run(
          action === "End" ? StopStream.make() : StartStream.make()
        )
    },
    ClickedPinToggle: ($) => $.evolve({ pinned: (pinned) => !pinned }).run(TogglePin.make()),
    ClickedLaunchObs: ($) => $.run(OpenApp.make({ path: APP_PATHS.obs })),
    ClickedOpenObs: ($) => $.run(OpenApp.make({ path: APP_PATHS.obs })),
    ClickedOpenChat: ($) => $.run(OpenApp.make({ path: APP_PATHS.chat })),
    ClickedOpenBrave: ($) => $.run(OpenApp.make({ path: APP_PATHS.brave })),
    CompletedRelinkCaptures: ($, { relinkedInputs }) =>
      relinkedInputs.length === 0
        ? $.model
        : $.evolve({ notice: `Relinked ${relinkedInputs.join(", ")}` }),
    FailedSwitchScene: ($, { reason }) => $.evolve({ error: reason }),
    FailedToggleInputMute: ($, { reason }) => $.evolve({ error: reason }),
    FailedStartStream: ($, { reason }) => $.evolve({ error: reason }),
    FailedStopStream: ($, { reason }) => $.evolve({ error: reason })
  },
  subscriptions: ({ model, queries }) => {
    const obs = obsStateOf(queries.obs)
    return [
      Subscription.make(
        "pin-changes",
        Stream.unwrap(NativeBridge.useSync((bridge) => bridge.pinChanges)).pipe(
          Stream.map((pinned) => StreamSwitcherMessage.ChangedPinState({ pinned }))
        )
      ),
      obs.connected &&
        Subscription.make(
          "capture-watch",
          Stream.tick("4 seconds").pipe(Stream.as(StreamSwitcherMessage.TickedCaptureWatch()))
        ),
      obs.streamStartedAt !== null &&
        Subscription.make(
          "stream-clock",
          Stream.tick("1 second").pipe(
            Stream.mapEffect(() => Clock.currentTimeMillis),
            Stream.map((now) => StreamSwitcherMessage.TickedStreamClock({ now }))
          )
        ),
      model.confirming !== null &&
        Subscription.make(
          "confirm-stream-timeout",
          Stream.fromEffect(Effect.as(Effect.sleep("3500 millis"), StreamSwitcherMessage.ExpiredStreamConfirm()))
        ),
      model.notice !== null &&
        Subscription.make(
          "notice-timeout",
          Stream.fromEffect(Effect.as(Effect.sleep("6 seconds"), StreamSwitcherMessage.ExpiredNotice()))
        )
    ]
  },
  head: ({ queries }) => [
    Head.title(obsStateOf(queries.obs).streamStartedAt === null ? "Stream Switcher" : "Stream Switcher · LIVE")
  ],
  view: streamSwitcherView
})

export const StreamSwitcher = StreamSwitcherNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetObsState.layer,
      SwitchScene.layer,
      ToggleInputMute.layer,
      StartStream.layer,
      StopStream.layer,
      RelinkCaptures.layer,
      TogglePin.layer,
      OpenApp.layer
    ).pipe(Layer.provideMerge(ObsClient.layer))
  )
)
