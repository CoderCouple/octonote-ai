/**
 * Puts window.octonoteDesktop (the IDE terminal contract, see
 * src/shared/contract.ts) on the page — only when the page is the IDE (/ide on
 * the Octonote web origin). Published pages, sign-in pages and anything else
 * that loads in the window get nothing. Main checks the sender's URL again on
 * every message, and reloads the page when an in-page navigation crosses into
 * or out of /ide, so the bridge only ever lives in an IDE document.
 *
 * Runs sandboxed: only `electron` can be imported, so this file is bundled.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { isIdePath } from "../main/url-policy";
import {
  ARG_ORIGIN,
  ARG_VERSION,
  IPC,
  type OctonoteDesktopBridge,
} from "../shared/contract";

function arg(prefix: string): string | null {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

const origin = arg(ARG_ORIGIN);

if (
  origin &&
  window.location.origin === origin &&
  isIdePath(window.location.pathname)
) {
  const bridge: OctonoteDesktopBridge = {
    version: arg(ARG_VERSION) ?? "0.0.0",
    platform: process.platform,
    terminal: {
      open: (opts) => ipcRenderer.invoke(IPC.open, opts) as Promise<string>,
      write: (id, data) => ipcRenderer.send(IPC.write, id, data),
      resize: (id, cols, rows) => ipcRenderer.send(IPC.resize, id, cols, rows),
      close: (id) => ipcRenderer.send(IPC.close, id),
      onData(cb) {
        // Never hand the page the IPC event (it carries the sender).
        const listener = (_e: IpcRendererEvent, id: string, data: string) =>
          cb(id, data);
        ipcRenderer.on(IPC.data, listener);
        return () => void ipcRenderer.removeListener(IPC.data, listener);
      },
      onExit(cb) {
        const listener = (_e: IpcRendererEvent, id: string, code: number) =>
          cb(id, code);
        ipcRenderer.on(IPC.exit, listener);
        return () => void ipcRenderer.removeListener(IPC.exit, listener);
      },
    },
    agents: {
      detect: () => ipcRenderer.invoke(IPC.detect),
    },
  };
  contextBridge.exposeInMainWorld("octonoteDesktop", bridge);
}
