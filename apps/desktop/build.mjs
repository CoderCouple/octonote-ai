// Bundles the main process and the preload into dist/ (CommonJS, as Electron
// loads them). electron, node-pty (native) and electron-updater stay external.
import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: true,
  logLevel: "info",
  external: ["electron", "node-pty", "electron-updater"],
};

await Promise.all([
  build({
    ...common,
    entryPoints: ["src/main/main.ts"],
    outfile: "dist/main.cjs",
  }),
  // The sandboxed preload can only require "electron", so everything else is bundled in.
  build({
    ...common,
    entryPoints: ["src/preload/preload.ts"],
    outfile: "dist/preload.cjs",
  }),
]);
