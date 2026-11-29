import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { ObsEvent } from "./Obs.ts"
import { authenticate, decodeEvent, decodeFrame, isResyncEvent, parseTimecode } from "./ObsProtocol.ts"

describe("authenticate", () => {
  it("matches the obs-websocket v5 challenge response", () => {
    assert.strictEqual(
      authenticate(
        "supersecret",
        "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=",
        "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY="
      ),
      "sQBlPUYd9mki/3XVFBp4Pt08FCMWdMVIqnFWdEitUME="
    )
  })
})

describe("decodeFrame", () => {
  it("decodes a Hello with an auth challenge, ignoring extra fields", () => {
    const frame = decodeFrame(JSON.stringify({
      op: 0,
      d: { obsWebSocketVersion: "5.5.0", rpcVersion: 1, authentication: { challenge: "c", salt: "s" } }
    }))
    assert.deepStrictEqual(frame, Option.some({ op: 0, d: { authentication: { challenge: "c", salt: "s" } } }))
  })

  it("decodes a failed request response", () => {
    const frame = decodeFrame(JSON.stringify({
      op: 7,
      d: { requestType: "X", requestId: "r1", requestStatus: { result: false, code: 600, comment: "nope" } }
    }))
    assert.deepStrictEqual(
      frame,
      Option.some({ op: 7, d: { requestId: "r1", requestStatus: { result: false, code: 600, comment: "nope" } } })
    )
  })

  it("rejects malformed JSON and unknown ops", () => {
    assert.isTrue(Option.isNone(decodeFrame("{not json")))
    assert.isTrue(Option.isNone(decodeFrame(JSON.stringify({ op: 9, d: {} }))))
  })
})

describe("decodeEvent", () => {
  it("maps the events the switcher follows", () => {
    assert.deepStrictEqual(
      decodeEvent("CurrentProgramSceneChanged", { sceneName: "2 - Cams + Brave", sceneUuid: "u" }),
      Option.some(ObsEvent.ProgramSceneChanged({ sceneName: "2 - Cams + Brave" }))
    )
    assert.deepStrictEqual(
      decodeEvent("InputMuteStateChanged", { inputName: "Stream Mic", inputMuted: true }),
      Option.some(ObsEvent.InputMuteChanged({ inputName: "Stream Mic", muted: true }))
    )
    assert.deepStrictEqual(
      decodeEvent("StreamStateChanged", { outputActive: true, outputState: "OBS_WEBSOCKET_OUTPUT_STARTED" }),
      Option.some(ObsEvent.StreamStateChanged({ active: true }))
    )
  })

  it("drops other events and malformed data", () => {
    assert.isTrue(Option.isNone(decodeEvent("InputVolumeChanged", { inputName: "x" })))
    assert.isTrue(Option.isNone(decodeEvent("StreamStateChanged", { outputActive: "yes" })))
  })

  it("asks for a full resync when the scene list changes", () => {
    assert.isTrue(isResyncEvent("SceneListChanged"))
    assert.isFalse(isResyncEvent("CurrentProgramSceneChanged"))
  })
})

describe("parseTimecode", () => {
  it("reads hours, minutes and seconds and ignores milliseconds", () => {
    assert.strictEqual(parseTimecode("01:02:03.456"), 3723)
  })

  it("returns 0 for anything else", () => {
    assert.strictEqual(parseTimecode("02:03"), 0)
    assert.strictEqual(parseTimecode("aa:bb:cc"), 0)
  })
})
