const { contextBridge, ipcRenderer, webUtils } = require("electron");

function droppedPaths(files) {
  return Array.from(files).map((file) => webUtils.getPathForFile(file)).filter(Boolean);
}

window.addEventListener("dragover", (event) => {
  event.preventDefault();
}, true);

window.addEventListener("drop", (event) => {
  event.preventDefault();
  const paths = droppedPaths(event.dataTransfer?.files || []);
  if (paths.length > 0) {
    window.dispatchEvent(new CustomEvent("feedforge:dropped-paths", { detail: paths }));
  }
}, true);

window.addEventListener("error", (event) => {
  ipcRenderer.send("app:rendererError", {
    type: "error",
    message: event.message || "",
    source: event.filename || "",
    line: event.lineno || 0,
    column: event.colno || 0,
    stack: event.error?.stack || ""
  });
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  ipcRenderer.send("app:rendererError", {
    type: "unhandledrejection",
    message: reason?.message || String(reason || ""),
    stack: reason?.stack || ""
  });
});

contextBridge.exposeInMainWorld("feedbackConverter", {
  songsterr: {
    analyze: url => ipcRenderer.invoke("songsterr:analyze", url),
    preview: payload => ipcRenderer.invoke("songsterr:preview", payload),
    searchVideos: payload => ipcRenderer.invoke("songsterr:search", payload),
    create: payload => ipcRenderer.invoke("songsterr:create", payload),
    checkOutput: payload => ipcRenderer.invoke("songsterr:checkOutput", payload),
    createBatch: payloads => ipcRenderer.invoke("songsterr:batch", payloads),
    findLyrics: payload => ipcRenderer.invoke("songsterr:lyrics", payload),
    importLrc: () => ipcRenderer.invoke("songsterr:lrc"),
    pickCover: () => ipcRenderer.invoke("songsterr:cover"),
    pickAudio: () => ipcRenderer.invoke("dialog:pickAudioStem", {}),
    pickOutput: () => ipcRenderer.invoke("dialog:pickOutput", {}),
    defaults: () => ipcRenderer.invoke("songsterr:defaults"),
    reveal: file => ipcRenderer.invoke("files:showInFolder", file),
    cancel: () => ipcRenderer.invoke("songsterr:cancel"),
    onProgress: callback => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on("songsterr:progress", listener);
      return () => ipcRenderer.removeListener("songsterr:progress", listener);
    }
  },
  pickPsarc: (options) => ipcRenderer.invoke("dialog:pickPsarc", options),
  pickFolder: (options) => ipcRenderer.invoke("dialog:pickFolder", options),
  pickFolderWithRoot: (options) => ipcRenderer.invoke("dialog:pickFolderWithRoot", options),
  pickAuditFolder: (options) => ipcRenderer.invoke("dialog:pickAuditFolder", options),
  pickOutput: (options) => ipcRenderer.invoke("dialog:pickOutput", options),
  pickCoverImage: (options) => ipcRenderer.invoke("dialog:pickCoverImage", options),
  pickAudioStem: (options) => ipcRenderer.invoke("dialog:pickAudioStem", options),
  pickDemucsInstallDir: (options) => ipcRenderer.invoke("dialog:pickDemucsInstallDir", options),
  pickPythonExecutable: (options) => ipcRenderer.invoke("dialog:pickPythonExecutable", options),
  expandPaths: (paths) => ipcRenderer.invoke("files:expandPaths", paths),
  onDroppedPaths: (callback) => {
    const listener = (event) => callback(event.detail);
    window.addEventListener("feedforge:dropped-paths", listener);
    return () => window.removeEventListener("feedforge:dropped-paths", listener);
  },
  inspect: (inputPath, options) => ipcRenderer.invoke("converter:inspect", inputPath, options),
  planConversions: (payload) => ipcRenderer.invoke("converter:planConversions", payload),
  cancelPlanning: () => ipcRenderer.invoke("converter:cancelPlanning"),
  onPlanningProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("converter:planProgress", listener);
    return () => ipcRenderer.removeListener("converter:planProgress", listener);
  },
  convert: (payload) => ipcRenderer.invoke("converter:convert", payload),
  exportAudio: (payload) => ipcRenderer.invoke("converter:exportAudio", payload),
  exportGp5: (payload) => ipcRenderer.invoke("feedpak:exportGp5", payload),
  updateFeedpak: (payload) => ipcRenderer.invoke("feedpak:update", payload),
  organizeFeedpaks: (payload) => ipcRenderer.invoke("feedpak:organize", payload),
  auditFeedpakLibrary: (payload) => ipcRenderer.invoke("audit:feedpakLibrary", payload),
  onAuditProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("audit:progress", listener);
    return () => ipcRenderer.removeListener("audit:progress", listener);
  },
  openAuditReport: (filePath) => ipcRenderer.invoke("audit:openReport", filePath),
  showFileInFolder: (filePath) => ipcRenderer.invoke("files:showInFolder", filePath),
  deleteFiles: (filePaths) => ipcRenderer.invoke("files:delete", filePaths),
  getStemServerStatus: () => ipcRenderer.invoke("stemServer:status"),
  checkStemServer: options => ipcRenderer.invoke("stemServer:check", options),
  getStemServerModels: (options) => ipcRenderer.invoke("stemServer:models", options),
  startStemServer: (options) => ipcRenderer.invoke("stemServer:start", options),
  stopStemServer: () => ipcRenderer.invoke("stemServer:stop"),
  freeStemServerPort: () => ipcRenderer.invoke("stemServer:freePort"),
  getAppVersion: () => ipcRenderer.invoke("app:version"),
  getDebugLogInfo: () => ipcRenderer.invoke("app:debugLogInfo"),
  openDebugLog: () => ipcRenderer.invoke("app:openDebugLog"),
  openDebugLogFolder: () => ipcRenderer.invoke("app:openDebugLogFolder"),
  getPythonInfo: (options) => ipcRenderer.invoke("app:pythonInfo", options),
  openPythonDownload: () => ipcRenderer.invoke("app:openPythonDownload"),
  openSupport: () => ipcRenderer.invoke("app:openSupport"),
  openWebsite: () => ipcRenderer.invoke("app:openWebsite"),
  openDiscord: () => ipcRenderer.invoke("app:openDiscord"),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  downloadUpdate: version => ipcRenderer.invoke("updates:download",version),
  cancelUpdate: () => ipcRenderer.invoke("updates:cancel"),
  installUpdate: version => ipcRenderer.invoke("updates:install",version),
  onUpdateProgress: callback => {
    const listener = (_, percent) => callback(percent);
    ipcRenderer.on("updates:progress", listener);
    return () => ipcRenderer.removeListener("updates:progress", listener);
  },
  openLatestRelease: (url) => ipcRenderer.invoke("updates:openLatest", url)
});
