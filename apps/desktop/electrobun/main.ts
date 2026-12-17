import { BrowserView, BrowserWindow } from "electrobun/main";
import type { PreviewRpc } from "./contracts.js";
import { createPreviewHost } from "./preview-host.js";

const url = "views://preview/index.html";
const window = new BrowserWindow({
  title: "OpenAdminOS Electrobun Preview",
  url,
  frame: { width: 1040, height: 730 },
  renderer: "native",
  allowedProtocols: { views: true, appData: false },
  navigationRules: JSON.stringify([url]),
  rpc: BrowserView.defineRPC<PreviewRpc>({ handlers: { requests: createPreviewHost() } }),
});

window.on("close", () => process.exit(0));
