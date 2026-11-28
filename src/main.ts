import "./styles.css"
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { StreamSwitcher } from "./components/StreamSwitcher.ts"
import { NativeBridge, readHostConfig } from "./services/NativeBridge.ts"
import { ObsClient } from "./services/ObsClient.ts"

const hostConfig = readHostConfig()

const Main = BrowserHost.mount(
  StreamSwitcher,
  { initialPinned: hostConfig.initialPinned },
  document.getElementById("root")!
).pipe(
  Layer.provide(
    Layer.mergeAll(
      ObsClient.layerWebSocket({ port: hostConfig.port, password: hostConfig.password }),
      NativeBridge.layerWebKit
    )
  )
)

Layer.launch(Main).pipe(Effect.runFork)
