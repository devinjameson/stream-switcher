import Cocoa
import WebKit

let args = CommandLine.arguments
let htmlPath = args[1], outPath = args[2]
let width = CGFloat(Double(args.count > 3 ? args[3] : "410")!), height = CGFloat(Double(args.count > 4 ? args[4] : "590")!)
let extraJS = args.count > 5 ? args[5] : ""

class Snapper: NSObject, WKNavigationDelegate {
  let web: WKWebView
  init(_ web: WKWebView) { self.web = web }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
      webView.evaluateJavaScript(extraJS) { _, _ in
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
          let cfg = WKSnapshotConfiguration()
          webView.takeSnapshot(with: cfg) { image, error in
            guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else { print("snapshot failed", error as Any); exit(1) }
            try! png.write(to: URL(fileURLWithPath: outPath)); exit(0)
          }
        }
      }
    }
  }
}

let app = NSApplication.shared
app.appearance = NSAppearance(named: .darkAqua)
let config = WKWebViewConfiguration()
var injected = "{}"
let creds = NSString(string: "~/Library/Application Support/obs-studio/stream-assets/local-credentials.json").expandingTildeInPath
if let override = ProcessInfo.processInfo.environment["SNAP_CONFIG"] { injected = override } else if let s = try? String(contentsOfFile: creds, encoding: .utf8) { injected = s }
config.userContentController.addUserScript(WKUserScript(source: "window.STREAM_SWITCHER_CONFIG = \(injected); window.INITIAL_PINNED = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
window.appearance = NSAppearance(named: .darkAqua)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
window.contentView = web
let snapper = Snapper(web)
web.navigationDelegate = snapper
let url = URL(fileURLWithPath: htmlPath)
web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
DispatchQueue.main.asyncAfter(deadline: .now() + 20) { print("timeout"); exit(2) }
app.run()
