const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("openAdminOSPreview", {
  load: () => ipcRenderer.invoke("preview-load"),
  ready: () => ipcRenderer.invoke("preview-ready"),
  review: userId => ipcRenderer.invoke("preview-review", userId),
  apply: approval => ipcRenderer.invoke("preview-apply", approval),
});
