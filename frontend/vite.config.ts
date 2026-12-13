import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Notes on WASM / SharedArrayBuffer:
// - initSDK() runs single-threaded by default. That mode does NOT need SharedArrayBuffer,
//   so no COOP/COEP headers are required. This keeps Vercel and GitHub Pages hosting trivial.
//   Only multi-threaded initSDK({ thread: n }) would need cross-origin isolation headers.
// - The relayer SDK is excluded from dep pre-bundling. esbuild pre-bundling can break
//   `new URL("*.wasm", import.meta.url)` asset resolution inside SDK builds.
// - build.target "esnext" allows top-level await and BigInt literals, which the SDK may use.
// - base "./" makes dist/ work from a sub-path, e.g. GitHub Pages /<repo>/.
export default defineConfig({
  base: "./",
  plugins: [react()],
  optimizeDeps: {
    exclude: ["@zama-fhe/relayer-sdk"],
  },
  build: {
    target: "esnext",
  },
  worker: {
    format: "es",
  },
});
