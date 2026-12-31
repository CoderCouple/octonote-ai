/**
 * Auto-update (electron-updater), behind a flag until the update feed is
 * hosted: on only in a packaged build with OCTONOTE_AUTO_UPDATE=1. The feed URL
 * is set at build time in electron-builder.config.cjs (OCTONOTE_UPDATE_URL).
 * macOS only installs signed + notarized updates.
 */
import { app } from "electron";

export function autoUpdateEnabled(
  env: Record<string, string | undefined>,
  packaged: boolean,
): boolean {
  return packaged && env.OCTONOTE_AUTO_UPDATE === "1";
}

export async function startAutoUpdate(): Promise<void> {
  if (!autoUpdateEnabled(process.env, app.isPackaged)) return;
  try {
    const { autoUpdater } = await import("electron-updater");
    autoUpdater.autoDownload = true;
    autoUpdater.on("error", (err) => console.error("[updater]", err));
    await autoUpdater.checkForUpdatesAndNotify();
    // Check again every 6 hours while the app stays open.
    setInterval(
      () => void autoUpdater.checkForUpdatesAndNotify().catch(() => {}),
      6 * 60 * 60 * 1000,
    ).unref();
  } catch (err) {
    console.error("[updater] check failed:", err);
  }
}
