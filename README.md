# Stream Switcher

A lightweight, always-on-top macOS floating scene switcher for **OBS Studio**, built with [Effect UI](https://github.com/Effect-TS/ui) (`@effect/ui`, `@effect/ui-kit`, `effect` v4) and a minimal native Swift `WKWebView` host.

Designed to sit in the corner of a non-streaming display so you can click scenes, mute audio, and toggle live streaming with your mouse—no hotkeys or browser tabs required.

## Features

* **Live OBS WebSocket v5 sync** — auto-reads port & password directly from `~/Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json` and auto-reconnects if OBS restarts.
* **1-click scene switching** — dynamically lists OBS scenes (hiding `_`-prefixed helper scenes like `_Corner Cam`) with an **ON AIR** highlight.
* **Audio safety** — 1-click toggles for `Stream Mic` and `Desktop Audio`, plus automatic mic-lock UI when on a `Step Away` / `Muted` scene.
* **2-click Go Live / End Stream guard** — prevents accidental starts/stops with a 3.5s Effect `Subscription` confirmation timeout and live broadcast clock.
* **Native floating macOS window** — toggleable **Pin on Top**, remembers window position across displays, draggable titlebar, and quick-launch buttons for OBS, Social Stream, and Brave.

## Architecture

* `src/components/StreamSwitcher.ts` — `Html.component` with `Schema` props/model, `UiSchema.TaggedEnum` messages, `Command.Service`s, keyed `Subscription`s, and `@effect/ui-kit` `Button`s.
* `src/services/ObsClient.ts` — Effect `Context.Service` + `Layer` wrapping OBS WebSocket v5 (`PubSub` event stream + scoped finalizer).
* `src/services/NativeBridge.ts` — Effect `Context.Service` bridging `WKScriptMessageHandler` (`togglePin`, `openApp`).
* `src/domain/Obs.ts` & `src/domain/Sha256.ts` — domain Schemas, helpers, and pure-TS SHA-256 auth for `file://` `WKWebView`.
* `main.swift` — ~130-line macOS `AppKit` + `WKWebView` shell.

## Commands

```sh
pnpm install
pnpm check       # TypeScript typecheck
pnpm test        # Vitest Story & HtmlScene tests
pnpm build:app   # Build Effect UI bundle + compile & sign /Applications/Stream Switcher.app
```

## Prerequisites

1. **macOS 14+** with Xcode Command Line Tools (`swiftc`).
2. **OBS Studio** with **Tools → WebSocket Server Settings → Enable WebSocket server** enabled.
