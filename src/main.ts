import "./styles.css"
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Socket } from "effect/socket"
import { StreamSwitcher } from "./components/StreamSwitcher.ts"
import { NativeBridge, readHostConfig } from "./services/NativeBridge.ts"
import { ObsConnection } from "./services/ObsClient.ts"

const hostConfig = readHostConfig()

const Main = BrowserHost.mount(
  StreamSwitcher,
  { initialPinned: hostConfig.initialPinned },
  document.getElementById("root")!
).pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(ObsConnection)({
        url: `ws://127.0.0.1:${hostConfig.port}`,
        password: hostConfig.password
      }),
      Socket.layerWebSocketConstructorGlobal,
      NativeBridge.layerWebKit
    )
  )
)

Layer.launch(Main).pipe(Effect.runFork)
