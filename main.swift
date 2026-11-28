import Cocoa
import WebKit

class TitlebarDragView: NSView {
    override func mouseDown(with event: NSEvent) {
        window?.performDrag(with: event)
    }

    override var mouseDownCanMoveWindow: Bool {
        return true
    }
}

class BridgeHandler: NSObject, WKScriptMessageHandler {
    weak var window: NSWindow?
    weak var webView: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        switch action {
        case "togglePin":
            guard let win = window else { return }
            let pinned = (win.level != .floating)
            win.level = pinned ? .floating : .normal
            UserDefaults.standard.set(pinned, forKey: "alwaysOnTop")
            webView?.evaluateJavaScript("window.onPinStateChanged && window.onPinStateChanged(\(pinned));", completionHandler: nil)

        case "openApp":
            if let path = body["path"] as? String {
                let url = URL(fileURLWithPath: path)
                NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
            }

        case "copyText":
            if let text = body["text"] as? String {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }

        default:
            break
        }
    }
}

func loadObsWebSocketConfigJSON() -> String {
    // Prefer OBS Studio's native obs-websocket config so the app works out-of-the-box on any Mac.
    let obsWsPath = NSString(string: "~/Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json").expandingTildeInPath
    if let data = try? Data(contentsOf: URL(fileURLWithPath: obsWsPath)),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        let port = (obj["server_port"] as? Int) ?? 4455
        let authRequired = (obj["auth_required"] as? Bool) ?? false
        let password = authRequired ? ((obj["server_password"] as? String) ?? "") : ""
        let payload: [String: Any] = ["ws_port": port, "ws_password": password]
        if let encoded = try? JSONSerialization.data(withJSONObject: payload),
           let str = String(data: encoded, encoding: .utf8) {
            return str
        }
    }

    // Fallback to custom local-credentials.json if present.
    let fallbackPath = NSString(string: "~/Library/Application Support/obs-studio/stream-assets/local-credentials.json").expandingTildeInPath
    if let data = try? Data(contentsOf: URL(fileURLWithPath: fallbackPath)),
       let str = String(data: data, encoding: .utf8) {
        return str
    }

    return "{\"ws_port\":4455,\"ws_password\":\"\"}"
}

class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    let bridge = BridgeHandler()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)

        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Stream Switcher", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        NSApp.mainMenu = mainMenu

        let rect = NSRect(x: 120, y: 120, width: 410, height: 590)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Stream Switcher"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.10, alpha: 1.0)
        window.minSize = NSSize(width: 340, height: 460)
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.setFrameAutosaveName("StreamSwitcherMainWindow")

        let alwaysOnTop = UserDefaults.standard.object(forKey: "alwaysOnTop") as? Bool ?? true
        window.level = alwaysOnTop ? .floating : .normal

        let config = WKWebViewConfiguration()
        config.userContentController.add(bridge, name: "native")

        let injectedConfig = loadObsWebSocketConfigJSON()
        let scriptSrc = "window.STREAM_SWITCHER_CONFIG = \(injectedConfig); window.INITIAL_PINNED = \(alwaysOnTop ? "true" : "false");"
        let userScript = WKUserScript(source: scriptSrc, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(userScript)

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")

        bridge.window = window
        bridge.webView = webView

        window.contentView?.addSubview(webView)

        if let contentView = window.contentView {
            let dragHeight: CGFloat = 34
            let dragView = TitlebarDragView(frame: NSRect(
                x: 72,
                y: contentView.bounds.height - dragHeight,
                width: max(0, contentView.bounds.width - 72),
                height: dragHeight
            ))
            dragView.autoresizingMask = [.width, .minYMargin]
            contentView.addSubview(dragView, positioned: .above, relativeTo: webView)
        }

        if let htmlURL = Bundle.main.url(forResource: "ui", withExtension: "html") {
            webView.loadFileURL(htmlURL, allowingReadAccessTo: htmlURL.deletingLastPathComponent())
        }

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
