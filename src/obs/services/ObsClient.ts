import { Clock, Context, Deferred, Effect, HashMap, Layer, Option, Ref, Schema, type Scope, Stream, SubscriptionRef } from "effect"
import { Socket } from "effect/socket"
import {
  activeExtraStreams,
  applyObsEvent,
  type CameraBinding,
  type CameraDevice,
  type CaptureWindow,
  DESKTOP_AUDIO_INPUT,
  ObsCommandError,
  ObsEvent,
  type ObsState,
  offlineObsState,
  STREAM_MIC_INPUT,
  type WindowBinding
} from "#domain/Obs"
import {
  authenticate,
  decodeEvent,
  decodeFrame,
  EmptyResponse,
  EVENT_SUBSCRIPTIONS,
  InputMuteResponse,
  InputSettingsResponse,
  isResyncEvent,
  type ObsFrame,
  OutputListResponse,
  parseTimecode,
  PropertyItemsResponse,
  RPC_VERSION,
  SceneListResponse,
  StreamStatusResponse
} from "#domain/ObsProtocol"

export class ObsConnection extends Context.Service<ObsConnection, {
  readonly url: string
  readonly password: string
}>()("app/ObsConnection") {}

interface Session {
  readonly send: (frame: unknown) => Effect.Effect<void, ObsCommandError>
  readonly pending: Ref.Ref<HashMap.HashMap<string, Deferred.Deferred<unknown, ObsCommandError>>>
}

const REQUEST_TIMEOUT = "10 seconds"
const RECONNECT_DELAY = "1800 millis"

const textDecoder = new TextDecoder()

export class ObsClient extends Context.Service<ObsClient, {
  readonly state: Stream.Stream<ObsState>
  setScene(sceneName: string): Effect.Effect<void, ObsCommandError>
  toggleInputMute(inputName: string): Effect.Effect<void, ObsCommandError>
  readonly startStream: Effect.Effect<void, ObsCommandError>
  readonly stopStream: Effect.Effect<void, ObsCommandError>
  windowBinding(inputName: string): Effect.Effect<WindowBinding, ObsCommandError>
  bindWindow(inputName: string, windowId: number): Effect.Effect<void, ObsCommandError>
  cameraBinding(inputName: string): Effect.Effect<CameraBinding, ObsCommandError>
  bindCamera(inputName: string, deviceId: string): Effect.Effect<void, ObsCommandError>
}>()("app/ObsClient") {
  static readonly layer = Layer.effect(
    ObsClient,
    Effect.gen(function*() {
      const { url, password } = yield* ObsConnection
      const socket = yield* Socket.makeWebSocket(url)
      const state = yield* SubscriptionRef.make(offlineObsState)
      const session = yield* Ref.make(Option.none<Session>())
      const nextRequestId = yield* Ref.make(0)

      const emit = (event: ObsEvent) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => SubscriptionRef.update(state, (current) => applyObsEvent(current, event, now)))
        )

      const request = <A>(
        requestType: string,
        requestData: Record<string, unknown>,
        response: Schema.Decoder<A>
      ): Effect.Effect<A, ObsCommandError> =>
        Effect.gen(function*() {
          const current = yield* Ref.get(session)
          if (Option.isNone(current)) {
            return yield* new ObsCommandError({ reason: "OBS WebSocket is not connected" })
          }
          const { send, pending } = current.value
          const requestId = `r${yield* Ref.getAndUpdate(nextRequestId, (n) => n + 1)}`
          const reply = yield* Deferred.make<unknown, ObsCommandError>()
          yield* Ref.update(pending, HashMap.set(requestId, reply))
          yield* send({ op: 6, d: { requestType, requestId, requestData } })
          const data = yield* Deferred.await(reply).pipe(
            Effect.timeoutOrElse({
              duration: REQUEST_TIMEOUT,
              orElse: () => Effect.fail(new ObsCommandError({ reason: `OBS did not answer ${requestType}` }))
            }),
            Effect.ensuring(Ref.update(pending, HashMap.remove(requestId)))
          )
          return yield* Schema.decodeUnknownEffect(response)(data).pipe(
            Effect.mapError(() => new ObsCommandError({ reason: `OBS sent an unexpected ${requestType} response` }))
          )
        })

      const syncSnapshot = Effect.gen(function*() {
        const { sceneList, micMuted, desktopMuted, status } = yield* Effect.all({
          sceneList: request("GetSceneList", {}, SceneListResponse),
          micMuted: request("GetInputMute", { inputName: STREAM_MIC_INPUT }, InputMuteResponse).pipe(
            Effect.map((r) => r.inputMuted),
            Effect.orElseSucceed(() => false)
          ),
          desktopMuted: request("GetInputMute", { inputName: DESKTOP_AUDIO_INPUT }, InputMuteResponse).pipe(
            Effect.map((r) => r.inputMuted),
            Effect.orElseSucceed(() => true)
          ),
          status: request("GetStreamStatus", {}, StreamStatusResponse).pipe(
            Effect.orElseSucceed(() => ({ outputActive: false, outputTimecode: "00:00:00.000" }))
          )
        }, { concurrency: "unbounded" })
        yield* emit(ObsEvent.Synced({
          snapshot: {
            scenes: [...sceneList.scenes].reverse(),
            currentScene: sceneList.currentProgramSceneName,
            micMuted,
            desktopMuted,
            streaming: status.outputActive,
            streamSeconds: parseTimecode(status.outputTimecode)
          }
        }))
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("Could not read OBS state", cause)))

      const runSession = Effect.gen(function*() {
        const reader = yield* socket.reader
        const { write } = yield* socket.writer
        const pending = yield* Ref.make(HashMap.empty<string, Deferred.Deferred<unknown, ObsCommandError>>())
        const send = (frame: unknown) =>
          write(JSON.stringify(frame)).pipe(
            Effect.mapError(() => new ObsCommandError({ reason: "OBS connection lost" }))
          )

        yield* Effect.addFinalizer(() =>
          Effect.gen(function*() {
            const wasIdentified = Option.isSome(yield* Ref.getAndSet(session, Option.none()))
            const replies = HashMap.values(yield* Ref.getAndSet(pending, HashMap.empty()))
            yield* Effect.forEach(replies, (reply) =>
              Deferred.fail(reply, new ObsCommandError({ reason: "OBS disconnected" })))
            if (wasIdentified) yield* emit(ObsEvent.Disconnected())
          })
        )

        const handle = (frame: ObsFrame): Effect.Effect<void, ObsCommandError, Scope.Scope> => {
          switch (frame.op) {
            case 0: {
              const auth = frame.d.authentication
              return send({
                op: 1,
                d: {
                  rpcVersion: RPC_VERSION,
                  eventSubscriptions: EVENT_SUBSCRIPTIONS,
                  ...(auth && { authentication: authenticate(password, auth.salt, auth.challenge) })
                }
              })
            }
            case 2:
              return Ref.set(session, Option.some({ send, pending })).pipe(
                Effect.andThen(emit(ObsEvent.Connected())),
                Effect.andThen(Effect.forkScoped(syncSnapshot)),
                Effect.asVoid
              )
            case 5:
              return isResyncEvent(frame.d.eventType)
                ? Effect.asVoid(Effect.forkScoped(syncSnapshot))
                : Option.match(decodeEvent(frame.d.eventType, frame.d.eventData), {
                  onNone: () => Effect.void,
                  onSome: (event) => Effect.asVoid(emit(event))
                })
            case 7:
              return Effect.gen(function*() {
                const { requestId, requestStatus, responseData } = frame.d
                const reply = HashMap.get(yield* Ref.get(pending), requestId)
                if (Option.isNone(reply)) return
                yield* requestStatus.result
                  ? Deferred.succeed(reply.value, responseData ?? {})
                  : Deferred.fail(
                    reply.value,
                    new ObsCommandError({
                      reason: requestStatus.comment ?? `OBS request failed (${requestStatus.code})`
                    })
                  )
              })
          }
        }

        return yield* reader.pull.pipe(
          Effect.flatMap((chunks) =>
            Effect.forEach(chunks, (chunk) =>
              Option.match(decodeFrame(typeof chunk === "string" ? chunk : textDecoder.decode(chunk)), {
                onNone: () => Effect.void,
                onSome: handle
              }), { discard: true })
          ),
          Effect.forever
        )
      }).pipe(Effect.scoped)

      yield* runSession.pipe(
        Effect.ignore,
        Effect.andThen(Effect.sleep(RECONNECT_DELAY)),
        Effect.forever,
        Effect.forkScoped
      )

      const command = (requestType: string, requestData: Record<string, unknown> = {}) =>
        Effect.asVoid(request(requestType, requestData, EmptyResponse))

      const stopExtraStreams = request("GetOutputList", {}, OutputListResponse).pipe(
        Effect.flatMap(({ outputs }) =>
          Effect.forEach(activeExtraStreams(outputs), (outputName) => command("StopOutput", { outputName }), {
            discard: true
          })
        )
      )

      return ObsClient.of({
        state: SubscriptionRef.changes(state),
        setScene: (sceneName) => command("SetCurrentProgramScene", { sceneName }),
        toggleInputMute: (inputName) => command("ToggleInputMute", { inputName }),
        startStream: command("StartStream"),
        stopStream: Effect.gen(function*() {
          const main = yield* Effect.exit(command("StopStream"))
          yield* stopExtraStreams
          return yield* main
        }),
        windowBinding: (inputName) =>
          Effect.all({
            settings: request("GetInputSettings", { inputName }, InputSettingsResponse),
            list: request("GetInputPropertiesListPropertyItems", { inputName, propertyName: "window" }, PropertyItemsResponse)
          }).pipe(
            Effect.map(({ settings, list }): WindowBinding => ({
              boundId: settings.inputSettings.window ?? 0,
              windows: list.propertyItems.flatMap((item): Array<CaptureWindow> =>
                typeof item.itemValue === "number" ? [{ name: item.itemName, id: item.itemValue }] : []
              )
            }))
          ),
        bindWindow: (inputName, windowId) =>
          command("SetInputSettings", { inputName, inputSettings: { window: windowId }, overlay: true }),
        cameraBinding: (inputName) =>
          Effect.all({
            settings: request("GetInputSettings", { inputName }, InputSettingsResponse),
            list: request("GetInputPropertiesListPropertyItems", { inputName, propertyName: "device" }, PropertyItemsResponse)
          }).pipe(
            Effect.map(({ settings, list }): CameraBinding => ({
              boundId: settings.inputSettings.device ?? "",
              boundName: settings.inputSettings.device_name ?? "",
              devices: list.propertyItems.flatMap((item): Array<CameraDevice> =>
                typeof item.itemValue === "string"
                  ? [{ name: item.itemName, id: item.itemValue, enabled: item.itemEnabled ?? true }]
                  : []
              )
            }))
          ),
        bindCamera: (inputName, deviceId) =>
          command("SetInputSettings", { inputName, inputSettings: { device: deviceId }, overlay: true })
      })
    })
  )
}
