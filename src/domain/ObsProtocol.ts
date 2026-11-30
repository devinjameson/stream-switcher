import { Option, Schema } from "effect"
import { ObsEvent } from "./Obs.ts"
import { sha256Base64 } from "./Sha256.ts"

export const RPC_VERSION = 1

export const EVENT_SUBSCRIPTIONS = 127

export const HelloFrame = Schema.Struct({
  op: Schema.Literal(0),
  d: Schema.Struct({
    authentication: Schema.optionalKey(Schema.Struct({ challenge: Schema.String, salt: Schema.String }))
  })
})

export const IdentifiedFrame = Schema.Struct({
  op: Schema.Literal(2)
})

export const EventFrame = Schema.Struct({
  op: Schema.Literal(5),
  d: Schema.Struct({
    eventType: Schema.String,
    eventData: Schema.optionalKey(Schema.Unknown)
  })
})

export const RequestResponseFrame = Schema.Struct({
  op: Schema.Literal(7),
  d: Schema.Struct({
    requestId: Schema.String,
    requestStatus: Schema.Struct({
      result: Schema.Boolean,
      code: Schema.Number,
      comment: Schema.optionalKey(Schema.String)
    }),
    responseData: Schema.optionalKey(Schema.Unknown)
  })
})

export const ObsFrame = Schema.Union([HelloFrame, IdentifiedFrame, EventFrame, RequestResponseFrame])
export type ObsFrame = typeof ObsFrame.Type

const decodeFrameOption = Schema.decodeUnknownOption(ObsFrame)

export const decodeFrame = (text: string): Option.Option<ObsFrame> => {
  try {
    return decodeFrameOption(JSON.parse(text))
  } catch {
    return Option.none()
  }
}

export const authenticate = (password: string, salt: string, challenge: string): string =>
  sha256Base64(sha256Base64(password + salt) + challenge)

export const SceneListResponse = Schema.Struct({
  currentProgramSceneName: Schema.String,
  scenes: Schema.Array(Schema.Struct({ sceneName: Schema.String }))
})

export const InputMuteResponse = Schema.Struct({
  inputMuted: Schema.Boolean
})

export const StreamStatusResponse = Schema.Struct({
  outputActive: Schema.Boolean,
  outputTimecode: Schema.String
})

export const OutputListResponse = Schema.Struct({
  outputs: Schema.Array(Schema.Struct({ outputName: Schema.String, outputActive: Schema.Boolean }))
})

export const InputSettingsResponse = Schema.Struct({
  inputSettings: Schema.Struct({
    window: Schema.optionalKey(Schema.Number),
    device: Schema.optionalKey(Schema.String),
    device_name: Schema.optionalKey(Schema.String)
  })
})

export const PropertyItemsResponse = Schema.Struct({
  propertyItems: Schema.Array(Schema.Struct({
    itemName: Schema.String,
    itemValue: Schema.Unknown,
    itemEnabled: Schema.optionalKey(Schema.Boolean)
  }))
})

export const EmptyResponse = Schema.Unknown

const ProgramSceneChangedData = Schema.Struct({ sceneName: Schema.String })
const InputMuteStateChangedData = Schema.Struct({ inputName: Schema.String, inputMuted: Schema.Boolean })
const StreamStateChangedData = Schema.Struct({ outputActive: Schema.Boolean })

const RESYNC_EVENTS: ReadonlySet<string> = new Set(["SceneListChanged", "CurrentSceneCollectionChanged"])

export const isResyncEvent = (eventType: string): boolean => RESYNC_EVENTS.has(eventType)

export const decodeEvent = (eventType: string, eventData: unknown): Option.Option<ObsEvent> => {
  switch (eventType) {
    case "CurrentProgramSceneChanged":
      return Schema.decodeUnknownOption(ProgramSceneChangedData)(eventData).pipe(
        Option.map(({ sceneName }) => ObsEvent.ProgramSceneChanged({ sceneName }))
      )
    case "InputMuteStateChanged":
      return Schema.decodeUnknownOption(InputMuteStateChangedData)(eventData).pipe(
        Option.map(({ inputName, inputMuted }) => ObsEvent.InputMuteChanged({ inputName, muted: inputMuted }))
      )
    case "StreamStateChanged":
      return Schema.decodeUnknownOption(StreamStateChangedData)(eventData).pipe(
        Option.map(({ outputActive }) => ObsEvent.StreamStateChanged({ active: outputActive }))
      )
    default:
      return Option.none()
  }
}

export const parseTimecode = (timecode: string): number => {
  const [hours, minutes, seconds] = (timecode.split(".")[0] ?? "").split(":").map(Number)
  return [hours, minutes, seconds].every((n) => Number.isInteger(n))
    ? hours! * 3600 + minutes! * 60 + seconds!
    : 0
}
