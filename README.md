# Stream Switcher

A lightweight, always-on-top macOS floating scene switcher for **OBS Studio**, built with [Effect UI](https://github.com/Effect-TS/ui) (`@effect/ui`, `@effect/ui-kit`, `effect` v4) and a minimal native Swift `WKWebView` host.

Designed to sit in the corner of a non-streaming display so you can click scenes, mute audio, and toggle live streaming with your mouse—no hotkeys or browser tabs required.

## Features

* **Live OBS WebSocket v5 sync** — auto-reads port & password directly from `~/Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json` and auto-reconnects if OBS restarts.
* **1-click scene switching** — dynamically lists OBS scenes (hiding `_`-prefixed helper scenes like `_Corner Cam`) with an **ON AIR** highlight.
* **Audio safety** — 1-click toggles for `Stream Mic` and `Desktop Audio`, plus automatic mic-lock UI when on a `Step Away` / `Muted` scene.
* **2-click Go Live / End Stream guard** — prevents accidental starts/stops with a 3.5s Effect `Subscription` confirmation timeout and live broadcast clock.
* **Capture window relinking** — every 4s it checks the Brave, T3 Code and Ghostty window captures and rebinds any that point at a closed window, so reopening an app never leaves a black scene.
* **Styled after [ui.effect.website](https://ui.effect.website/)** — zinc palette, Inter + JetBrains Mono (bundled, SIL OFL), Lucide icons.
* **Native floating macOS window** — toggleable **Pin on Top**, remembers window position across displays, draggable titlebar, and quick-launch buttons for OBS, Social Stream, and Brave.

## Architecture

* `src/components/StreamSwitcher.ts` — `Html.component` with `Schema` props/model, `UiSchema.TaggedEnum` messages, `Command.Service`s, keyed `Subscription`s, and `@effect/ui-kit` `Button`s.
* `src/services/ObsClient.ts` — Effect `Context.Service` + `Layer` wrapping OBS WebSocket v5 (`PubSub` event stream + scoped finalizer).
* `src/services/NativeBridge.ts` — Effect `Context.Service` bridging `WKScriptMessageHandler` (`togglePin`, `openApp`).
* `src/domain/Obs.ts` & `src/domain/Sha256.ts` — domain Schemas, helpers, and pure-TS SHA-256 auth for `file://` `WKWebView`.
* `src/testing/fakes.ts` — in-memory OBS and native host `Layer`s for Play tests.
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

`obs/configure_obs.py` writes a complete OBS setup: a 1080p60 profile, Twitch plus YouTube and X via Aitum Multistream (stream keys left blank), five scenes with a rounded corner cam, the Step Away card, and obs-websocket with a generated password. **It overwrites your current OBS profile and scene collection**, so quit OBS first.

```sh
STREAM_CAMERA="Opal Composer" python3 obs/configure_obs.py
```

Credentials are stored in `~/Library/Application Support/obs-studio/stream-assets/local-credentials.json` and never leave the machine.

