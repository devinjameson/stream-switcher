import { ObsState } from "#domain/Obs"
import { Query } from "@effect/ui"
import { ObsClient } from "../obs/services/ObsClient.ts"

export class GetObsState extends Query.StreamService<GetObsState>()("obs/GetObsState", {
  success: ObsState
}) {
  static readonly layer = this.toLayer(ObsClient.useSync((obs) => () => obs.state))
}
