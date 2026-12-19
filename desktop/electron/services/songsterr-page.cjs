// Load the tab with the desktop app's Chromium engine, just like its web player.
async function readSongsterrPage(url, { BrowserWindow, signal, timeoutMs = 45000, videoTimeoutMs = 5000 }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !['songsterr.com', 'www.songsterr.com'].includes(parsed.hostname) ||
      parsed.username || parsed.password || (parsed.port && parsed.port !== '443') ||
      !parsed.pathname.startsWith('/a/wsa/')) throw new Error('Paste an HTTPS Songsterr tab link.');
  const songId = /-s(\d+)/i.exec(parsed.pathname)?.[1];
  if (!songId) throw new Error('Enter a Songsterr song tab link.');
  const browser = new BrowserWindow({ show: false, webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true,
    partition: 'feedforge-songsterr',
  } });
  browser.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Use Electron's standard engine identification for this isolated player.
  // The extra desktop product token makes the same public tab return an empty
  // HTTP 403. Keep the actual Chromium, Electron and platform versions intact.
  const contents = browser.webContents;
  const agent = contents.getUserAgent().replace(/\bfeedforge\/[^\s]+\s+/i, '');
  contents.session.setUserAgent(agent);
  contents.setUserAgent(agent);
  let status;
  contents.on('did-navigate', (_event, _url, code) => { status = code; });
  const close = () => { if (!browser.isDestroyed()) browser.destroy(); };
  const deadline = Date.now() + timeoutMs;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const stopped = new Promise((_, reject) => controller.signal.addEventListener('abort', () => {
    reject(new Error('Songsterr took too long to load the tab. Please try again.'));
  }, {once:true}));
  const timer = setTimeout(stop, timeoutMs);
  let retry;
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) throw new Error('Songsterr operation cancelled.');
    // The embedded chart is readable before images or other resources finish.
    const ready = new Promise(resolve => browser.webContents.once('dom-ready', resolve));
    const navigate = () => browser.loadURL(url).catch(() => {});
    // Retry once within the same budget only if navigation has produced no DOM.
    const stalled = new Promise(resolve => { retry = setTimeout(() => resolve(true), timeoutMs / 2); });
    const retryNeeded = await Promise.race([ready, navigate(), stopped, stalled]);
    clearTimeout(retry);
    if (retryNeeded === true && !controller.signal.aborted) await Promise.race([ready, navigate(), stopped]);
    while (!browser.isDestroyed() && Date.now() < deadline) {
      // WebContents.executeJavaScript waits for did-stop-loading. The main
      // frame can evaluate the already parsed DOM while subresources load.
      const stateText = await Promise.race([stopped, browser.webContents.mainFrame.executeJavaScript(
        'document.querySelector("script#state")?.textContent || null')]);
      if (stateText) {
        const state = JSON.parse(stateText);
        const meta = state?.meta?.current;
        if (String(meta?.songId) !== songId) throw new Error('Songsterr returned a different song.');
        const revision = /\/r(\d+)(?:\/|$)/.exec(parsed.pathname)?.[1];
        if (revision && String(meta.revisionId) !== revision) throw new Error('Songsterr returned a different tab revision.');
        const responses = {};
        if (Number.isSafeInteger(meta.revisionId) && Number.isSafeInteger(meta.songId)) {
          const videoUrl = `https://www.songsterr.com/api/video-points/${meta.songId}/${meta.revisionId}/list`;
          // A slow optional recording must never discard a valid chart.
          clearTimeout(timer);
          const video = new AbortController();
          const videoTimer = setTimeout(() => video.abort(), Math.max(0, Math.min(videoTimeoutMs, deadline - Date.now())));
          const requestSignal = AbortSignal.any([controller.signal, video.signal]);
          try {
            const aborted = new Promise(resolve => requestSignal.addEventListener('abort', () => resolve(null), {once:true}));
            const lookup = browser.webContents.session.fetch(videoUrl, { signal: requestSignal })
              .then(response => response.ok ? response.json() : undefined);
            const videos = await Promise.race([lookup, aborted]);
            if (Array.isArray(videos)) responses[videoUrl] = videos;
            else if (videos === null) responses[videoUrl] = []; // No linked recording.
          } catch { /* Allow the converter's normal fallback on ordinary network errors. */ }
          finally { clearTimeout(videoTimer); }
          // Avoid repeating a timed-out video request in the converter.
          if (video.signal.aborted) responses[videoUrl] = [];
        }
        if (controller.signal.aborted) throw new Error('Songsterr loading stopped.');
        return { url, state: { meta: { current: meta } }, responses };
      }
      if (status === 401 || status === 403) {
        throw new Error(`Songsterr refused this tab (HTTP ${status}). Check whether you can open it on Songsterr.`);
      }
      if (status === 404) throw new Error('Songsterr could not find this tab. Check the link.');
      if (status === 429) throw new Error('Songsterr is limiting requests. Please try again later.');
      await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 250))]);
    }
    throw new Error('Songsterr did not load the tab. Please try again shortly.');
  } catch (error) {
    if (signal?.aborted) throw new Error('Songsterr operation cancelled.');
    if (Date.now() >= deadline) throw new Error('Songsterr took too long to load the tab. Please try again.');
    throw error;
  } finally {
    clearTimeout(retry);
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    close();
  }
}

module.exports = { readSongsterrPage };
