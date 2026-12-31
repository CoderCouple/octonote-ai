/**
 * Octonote desktop: the web app's /ide in a window, plus local terminals.
 *
 * Security model (keep it):
 * - The renderer is sandboxed with context isolation and no Node. The only
 *   native reach is the preload bridge (window.octonoteDesktop), which the
 *   preload exposes only on the IDE (/ide on the Octonote web origin) and
 *   which main checks again on every message (main frame, still on /ide).
 *   An in-page navigation into or out of /ide reloads the page, so a document
 *   that isn't the IDE never holds the bridge.
 * - The window shows the web origin and our Supabase auth pages (/auth/v1/
 *   only); social sign-in itself runs in the system browser and comes back
 *   through octonote://auth/callback. Every other link opens in the system
 *   browser (http(s) only), and no page can open new windows, attach webviews
 *   or get device permissions.
 * - Deep links open only a short list of paths, never with a fragment.
 */
import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import * as path from "node:path";
import { ARG_ORIGIN, ARG_VERSION, IPC } from "../shared/contract";
import { detectAgents } from "./agents";
import { TerminalManager, type SessionSink } from "./terminal";
import { startAutoUpdate } from "./updater";
import {
  authHosts,
  bridgeAllowed,
  canOpenExternally,
  DEEP_LINK_SCHEME,
  deepLinkFromArgv,
  deepLinkToAppUrl,
  desktopUserAgent,
  ideUrl,
  isAppUrl,
  navigationDecision,
  resolveWebUrl,
  systemBrowserSignIn,
} from "./url-policy";

const web = resolveWebUrl(process.env.OCTONOTE_WEB_URL);
const policy = {
  webOrigin: web.origin,
  authHosts: authHosts(process.env.OCTONOTE_AUTH_HOSTS),
};
const terminals = new TerminalManager(
  { data: IPC.data, exit: IPC.exit },
  app.getVersion(),
);

let mainWindow: BrowserWindow | null = null;
let pendingDeepLink: string | null = deepLinkFromArgv(process.argv);

// ── Single instance + deep links ────────────────────────────────────────────

const primary = app.requestSingleInstanceLock();
if (!primary) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const link = deepLinkFromArgv(argv);
    if (link) openDeepLink(link);
    focusWindow();
  });
}

if (process.defaultApp && process.argv[1]) {
  // `electron .` while developing: register with the path to this app.
  app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [
    path.resolve(process.argv[1]),
  ]);
} else {
  app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
}

// macOS delivers octonote:// links here (also before the app is ready).
app.on("open-url", (event, url) => {
  event.preventDefault();
  openDeepLink(url);
});

function openDeepLink(link: string): void {
  const target = deepLinkToAppUrl(link, web);
  if (!target) return;
  if (!mainWindow) {
    pendingDeepLink = link;
    return;
  }
  void mainWindow.loadURL(target);
  focusWindow();
}

function focusWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// ── Navigation allowlist (every webContents, including any we didn't create) ─

function openExternal(url: string): void {
  if (canOpenExternally(url)) void shell.openExternal(url);
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  const guard = (event: { preventDefault(): void }, url: string) => {
    // Google / Apple / Microsoft sign-in: in the system browser, back via octonote://auth/callback.
    const signIn = systemBrowserSignIn(url, policy);
    if (signIn) {
      event.preventDefault();
      openExternal(signIn);
      return;
    }
    const decision = navigationDecision(url, policy);
    if (decision === "allow") return;
    event.preventDefault();
    if (decision === "external") openExternal(url);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-attach-webview", (event) => event.preventDefault());

  // The preload decides once per document whether to expose the bridge (only
  // on /ide). pushState can move a document into or out of /ide, so when it
  // does, load the new URL for real: the bridge then matches the page again.
  let bridged = false;
  contents.on("did-navigate", (_event, url) => {
    bridged = bridgeAllowed(url, web.origin);
  });
  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame && bridgeAllowed(url, web.origin) !== bridged)
      void contents.loadURL(url);
  });
});

// ── Terminal IPC (main frame of the IDE only) ───────────────────────────────

/** Checked on every message: the URL can have changed (pushState) since the page loaded. */
function trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return (
    !!frame &&
    frame === event.sender.mainFrame &&
    bridgeAllowed(frame.url, web.origin)
  );
}

const sinks = new WeakMap<WebContents, SessionSink>();

function sinkFor(contents: WebContents): SessionSink {
  let sink = sinks.get(contents);
  if (!sink) {
    sink = {
      id: contents.id,
      isDestroyed: () => contents.isDestroyed(),
      send: (channel, ...args) => contents.send(channel, ...args),
    };
    sinks.set(contents, sink);
    // A reload or a new page loses the page's listeners, so its terminals end with it.
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument)
        terminals.closeAllFor(contents.id);
    });
    contents.on("render-process-gone", () =>
      terminals.closeAllFor(contents.id),
    );
    contents.once("destroyed", () => terminals.closeAllFor(contents.id));
  }
  return sink;
}

function registerIpc(): void {
  ipcMain.handle(IPC.open, (event, opts: unknown) => {
    if (!trusted(event)) throw new Error("Not allowed.");
    return terminals.open(sinkFor(event.sender), opts);
  });
  ipcMain.on(IPC.write, (event, id: unknown, data: unknown) => {
    if (trusted(event)) terminals.write(sinkFor(event.sender), id, data);
  });
  ipcMain.on(IPC.resize, (event, id: unknown, cols: unknown, rows: unknown) => {
    if (trusted(event)) terminals.resize(sinkFor(event.sender), id, cols, rows);
  });
  ipcMain.on(IPC.close, (event, id: unknown) => {
    if (trusted(event)) terminals.close(sinkFor(event.sender), id);
  });
  ipcMain.handle(IPC.detect, (event) => {
    if (!trusted(event)) throw new Error("Not allowed.");
    return detectAgents();
  });
}

// ── Window ──────────────────────────────────────────────────────────────────

function createWindow(): void {
  const mac = process.platform === "darwin";
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: "Octonote",
    // Traffic lights sit over the sidebar header (48px tall); the web app pads it (html.octonote-desktop).
    ...(mac
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 16, y: 16 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: true,
      additionalArguments: [
        `${ARG_ORIGIN}${web.origin}`,
        `${ARG_VERSION}${app.getVersion()}`,
      ],
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const link = pendingDeepLink ? deepLinkToAppUrl(pendingDeepLink, web) : null;
  pendingDeepLink = null;
  void mainWindow.loadURL(link ?? ideUrl(web));
}

app.whenReady().then(() => {
  if (!primary) return;
  app.userAgentFallback = desktopUserAgent(
    app.userAgentFallback,
    app.getVersion(),
  );

  // No camera, microphone, location, notifications… for any page; only writing
  // to the clipboard and fullscreen, and only for the web app itself.
  const allowed = new Set(["clipboard-sanitized-write", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback) => {
      callback(
        allowed.has(permission) && isAppUrl(contents.getURL(), web.origin),
      );
    },
  );
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, origin) => {
      return allowed.has(permission) && origin === web.origin;
    },
  );

  registerIpc();
  createWindow();
  void startAutoUpdate();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => terminals.closeAll());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
