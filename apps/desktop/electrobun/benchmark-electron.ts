import { app, BrowserWindow, ipcMain } from "electron";
import { fileURLToPath } from "node:url";
import { createPreviewHost } from "./preview-host.js";
import { previewDataFolder } from "./workflow.js";

// The benchmark supplies a fresh profile before Chromium starts.
app.setPath("userData", previewDataFolder());
const api = createPreviewHost();
ipcMain.handle("preview-load", () => api.load());
ipcMain.handle("preview-ready", () => api.ready());
ipcMain.handle("preview-review", (_event, userId: string) => api.review(userId));
ipcMain.handle("preview-apply", (_event, approval: Parameters<typeof api.apply>[0]) => api.apply(approval));

void app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1040,
    height: 730,
    webPreferences: {
      preload: fileURLToPath(new URL("../benchmark-preload.cjs", import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  await window.loadFile(fileURLToPath(new URL("../dist/index.html", import.meta.url)));
}).catch(error => { console.error(error); app.exit(1); });

app.on("window-all-closed", () => app.quit());
