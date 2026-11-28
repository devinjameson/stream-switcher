import { defineConfig } from "vite"

export default defineConfig({
  build: {
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000,
    rollupOptions: {
      input: "src/main.ts",
      output: {
        format: "iife",
        name: "StreamSwitcherApp",
        entryFileNames: "bundle.js",
        assetFileNames: "bundle.[ext]"
      }
    }
  }
})
