// Rebuilds node-pty against this package's Electron (its ABI differs from Node's).
// As postinstall it never fails the install: it skips in CI/Vercel/Railway or
// when node-pty (optional) or Electron isn't installed, and only warns on
// errors. With --force (dev, dist, rebuild:native) a failure is an error.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const force = process.argv.includes("--force");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(root, "package.json"));

function skip(why) {
  console.log(`[desktop] skipping node-pty rebuild: ${why}`);
  process.exit(0);
}

if (
  !force &&
  (process.env.CI || process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT)
)
  skip("CI");

let electronVersion;
try {
  electronVersion = require("electron/package.json").version;
  require.resolve("node-pty/package.json");
} catch {
  if (force) {
    console.error(
      "[desktop] node-pty or electron isn't installed; run pnpm install first.",
    );
    process.exit(1);
  }
  skip("node-pty or electron not installed");
}

try {
  const { rebuild } = await import("@electron/rebuild");
  await rebuild({
    buildPath: root,
    electronVersion,
    onlyModules: ["node-pty"],
    force: true,
  });
  console.log(`[desktop] node-pty rebuilt for Electron ${electronVersion}`);
} catch (err) {
  if (force) {
    console.error("[desktop] node-pty rebuild failed:", err);
    process.exit(1);
  }
  console.warn(
    "[desktop] node-pty rebuild failed (terminals won't work until `pnpm --filter @octonote/desktop rebuild:native` succeeds):",
    err?.message ?? err,
  );
}
