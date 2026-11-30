# Stream Switcher

A lightweight, always-on-top macOS floating scene switcher for **OBS Studio**, built with [Effect UI](https://github.com/Effect-TS/ui) (`@effect/ui`, `@effect/ui-kit`, `effect` v4) and a minimal native Swift `WKWebView` host.

Designed to sit in the corner of a non-streaming display so you can click scenes, mute audio, and toggle live streaming with your mouse—no hotkeys or browser tabs required.

<p align="center"><img src="docs/screenshot.png" alt="Stream Switcher: OBS connected, five scenes with Terminal + Cam on air, mic live, app audio off" width="420"></p>

## Features

* **Live OBS WebSocket v5 sync** — auto-reads port & password directly from `~/Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json` and auto-reconnects if OBS restarts.
* **1-click scene switching** — dynamically lists OBS scenes (hiding `_`-prefixed helper scenes like `_Corner Cam`) with an **ON AIR** highlight.
* **Audio safety** — 1-click toggles for `Stream Mic` and `Desktop Audio`, plus automatic mic-lock UI when on a `Step Away` / `Muted` scene.
* **2-click Go Live / End Stream guard** — prevents accidental starts/stops with a 3.5s Effect `Subscription` confirmation timeout and live broadcast clock. End Stream also stops every extra Aitum Multistream destination (like X), which otherwise keeps streaming; the virtual camera stays on.
* **Capture relinking** — every 4s it checks the Brave, T3 Code, Ghostty and Android Emulator window captures and the camera, and relinks any that point at a closed window or a camera that came back under a new device ID, so reopening an app or restarting a virtual camera never leaves a black scene.
* **Styled after [ui.effect.website](https://ui.effect.website/)** — zinc palette, Inter + JetBrains Mono (bundled, SIL OFL), Lucide icons.
* **Native floating macOS window** — toggleable **Pin on Top**, remembers window position across displays, draggable titlebar, and quick-launch buttons for OBS, Social Stream, and Brave.

## Architecture

Laid out as the [Effect UI docs](https://github.com/Effect-TS/ui) describe: the root component at the top, shared types in `domain`, queries in `queries`, and services grouped by feature.

* `src/StreamSwitcher.ts` — the root `Html.component`. The Model holds only what the user did (pin, the Go Live confirmation, errors and notices). OBS's live state is the `obs` query, read from `h.queries`. Commands are silent on success and report `Failed*` messages. It provides its own domain Layers.
* `src/queries/GetObsState.ts` — a `Query.StreamService` over OBS's live state, so every watcher shares one stream.
* `src/obs/services/ObsClient.ts` — OBS WebSocket v5 client on Effect's `Socket`: one scoped session per connection (Hello → Identify → Identified), `Deferred`-backed requests with a timeout, Schema-decoded frames and responses, a reconnect loop, and OBS state kept in a `SubscriptionRef`.
* `src/host/services/NativeBridge.ts` — bridges the Swift host's `WKScriptMessageHandler` (`togglePin`, `openApp`) and its pin callback.
* `src/domain/` — Schemas and pure functions: `Obs.ts` (OBS state and how each event changes it, scene metadata, window picking), `ObsProtocol.ts` (wire frames, responses, auth), and `Sha256.ts` (pure-TS SHA-256, since `crypto.subtle` is unavailable to a `file://` `WKWebView`). Imported as `#domain/*`.
* `src/main.ts` — the entry. It provides only platform Layers: the WebSocket constructor, connection details and the native bridge.
* `src/testing/fakes.ts` — an in-memory OBS server behind a fake `WebSocket`, speaking the real protocol including the auth challenge, and a fake native host. Play tests run the real `ObsClient` against it.
* `obs/` — `configure_obs.py` (writes the OBS profile, scenes, websocket and multistream config), the Step Away card, and `obsws.py`, a tiny OBS WebSocket client for scripting.
* `scripts/snap.swift` — renders `ui.html` (or the Step Away card) to a PNG in an offscreen `WKWebView`, no screen-recording permission needed.
* `main.swift` — ~130-line macOS `AppKit` + `WKWebView` shell.

## Commands

```sh
pnpm install
pnpm check       # TypeScript typecheck
pnpm test        # Vitest Story, HtmlScene and Play tests
pnpm build:app   # Build Effect UI bundle + compile & sign /Applications/Stream Switcher.app
```

## Prerequisites

1. **macOS 14+** with Xcode Command Line Tools (`swiftc`).
2. **OBS Studio** with **Tools → WebSocket Server Settings → Enable WebSocket server** enabled.

## OBS setup

`obs/configure_obs.py` writes a complete OBS setup: a 1080p60 profile streaming to Twitch (key left blank), six scenes (Me + Friend; Cams + Brave; Cams + T3 Code + Brave; Cams + Ghostty + Brave; Step Away; Cams + Emulator + Brave), a Social Stream chat overlay, and obs-websocket with a generated password. "Cams" means your rounded corner cam with a friend's stacked above it. **It overwrites your current OBS profile and scene collection**, so quit OBS first. Add extra destinations like YouTube or X as outputs in the Aitum Multistream dock; they share the main encode.

```sh
STREAM_CAMERA="Opal Composer" python3 obs/configure_obs.py
```

Credentials are stored in `~/Library/Application Support/obs-studio/stream-assets/local-credentials.json` and never leave the machine.

### Chat overlay

The overlay shows chat messages you feature from [Social Stream Ninja](https://socialstream.ninja). The script writes the session ID and a chat dock link to `stream-assets/chat-links.txt`: set that session ID in the Social Stream app, connect your platforms' chats there, then click any message in the dock to pop it up on stream.

### Streaming with a friend

A guest joins through [VDO.Ninja](https://vdo.ninja), peer to peer with no accounts. The script writes two private links to `stream-assets/friend-links.txt`: send the first to your friend, and open the second yourself in a browser window that isn't on stream so they can see and hear you. Once they join, their camera sits in a rounded corner above yours in every Cams scene, and next to yours in Me + Friend; until then their spot is empty and invisible. Their voice is monitored to your output, so both of you should wear headphones.

