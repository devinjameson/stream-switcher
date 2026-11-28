import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import * as path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const distDir = path.join(root, "dist")
const js = readFileSync(path.join(distDir, "bundle.js"), "utf8")
const css = readFileSync(path.join(distDir, "bundle.css"), "utf8")

// Escape any closing script tags inside bundled JS
const safeJs = js.replace(/<\/script>/gi, "<\\/script>")

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Stream Switcher</title>
<style>
${css}
</style>
</head>
<body>
<div id="root"></div>
<script>
${safeJs}
</script>
</body>
</html>
`

const appDir = process.env.STREAM_SWITCHER_APP_DIR ?? "/Applications/Stream Switcher.app"
const macosDir = path.join(appDir, "Contents", "MacOS")
const resDir = path.join(appDir, "Contents", "Resources")

mkdirSync(macosDir, { recursive: true })
mkdirSync(resDir, { recursive: true })

// 1. Compile native macOS Swift WKWebView host
execFileSync(
  "swiftc",
  [
    "-O",
    "-framework",
    "Cocoa",
    "-framework",
    "WebKit",
    path.join(root, "main.swift"),
    "-o",
    path.join(macosDir, "StreamSwitcher")
  ],
  { stdio: "inherit" }
)

// 2. Write single-file Effect UI HTML bundle and app icon
const appHtml = path.join(resDir, "ui.html")
writeFileSync(appHtml, html, "utf8")

const iconSrc = path.join(root, "assets", "AppIcon.icns")
if (existsSync(iconSrc)) {
  copyFileSync(iconSrc, path.join(resDir, "AppIcon.icns"))
}

// 3. Write Info.plist
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>StreamSwitcher</string>
  <key>CFBundleIdentifier</key>
  <string>com.devinjameson.stream-switcher</string>
  <key>CFBundleName</key>
  <string>Stream Switcher</string>
  <key>CFBundleDisplayName</key>
  <string>Stream Switcher</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`
writeFileSync(path.join(appDir, "Contents", "Info.plist"), plist, "utf8")

// 4. Ad-hoc sign the app bundle
execFileSync("codesign", ["--force", "--deep", "--sign", "-", appDir], { stdio: "inherit" })

console.log(
  `Built Stream Switcher.app (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB UI bundle) -> ${appDir}`
)
