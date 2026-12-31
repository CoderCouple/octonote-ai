// electron-builder config. macOS first (signed, hardened runtime, notarized);
// Windows and Linux targets are declared so they build the same way later.
//
// Nothing secret lives here. Signing and notarization read the environment:
//   CSC_LINK / CSC_KEY_PASSWORD           Developer ID Application certificate (.p12)
//   APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER   notarization (App Store Connect API key)
//     or APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID
//   OCTONOTE_UPDATE_URL                   auto-update feed (default below; not hosted yet)
// Without them a local `pnpm dist:mac` makes an unsigned build that skips notarization.

const fs = require("node:fs");
const path = require("node:path");

// Hardened runtime entitlements (contents in README › Entitlements). Until the
// files are in resources/, electron-builder's own defaults apply (same keys).
const entitlement = (name) => {
  const file = path.join(__dirname, "resources", name);
  return fs.existsSync(file) ? file : undefined;
};

const updateUrl =
  process.env.OCTONOTE_UPDATE_URL || "https://octonote.ai/desktop/updates";
const notarize = Boolean(
  process.env.APPLE_API_KEY ||
  (process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD),
);

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: "ai.octonote.desktop",
  productName: "Octonote",
  copyright: "Copyright © Octonote AI",
  directories: { output: "release", buildResources: "resources" },
  files: ["dist/**/*", "package.json", "!**/*.map"],
  // node-pty is native: it can't run from inside the asar archive.
  asarUnpack: ["node_modules/node-pty/**/*"],
  npmRebuild: true,
  protocols: [{ name: "Octonote", schemes: ["octonote"] }],
  publish: [{ provider: "generic", url: updateUrl }],
  mac: {
    category: "public.app-category.productivity",
    target: [
      { target: "dmg", arch: ["arm64", "x64"] },
      // electron-updater updates macOS from the zip.
      { target: "zip", arch: ["arm64", "x64"] },
    ],
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: entitlement("entitlements.mac.plist"),
    entitlementsInherit: entitlement("entitlements.mac.inherit.plist"),
    notarize,
  },
  dmg: { sign: false },
  win: { target: [{ target: "nsis", arch: ["x64", "arm64"] }] },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
  },
  linux: {
    target: ["AppImage", "deb"],
    category: "Office",
    maintainer: "Octonote AI <hello@octonote.ai>",
  },
};
