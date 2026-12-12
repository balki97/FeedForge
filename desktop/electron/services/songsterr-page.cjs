// Load the tab with the desktop app's Chromium engine, just like its web player.
async function readSongsterrPage(url, { BrowserWindow, signal, timeoutMs = 45000 }) {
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
  const close = () => { if (!browser.isDestroyed()) browser.destroy(); };
  const deadline = Date.now() + timeoutMs;
  const controller = new AbortController();
  const stop = () => { controller.abort(); close(); };
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) throw new Error('Songsterr operation cancelled.');
    // An interim challenge can return an HTTP error before the page finishes loading.
    await browser.loadURL(url).catch(() => {});
    while (!browser.isDestroyed() && Date.now() < deadline) {
      const stateText = await browser.webContents.executeJavaScript(
        'document.querySelector("script#state")?.textContent || null');
      if (stateText) {
        const state = JSON.parse(stateText);
        const meta = state?.meta?.current;
        if (String(meta?.songId) !== songId) throw new Error('Songsterr returned a different song.');
        const revision = /\/r(\d+)(?:\/|$)/.exec(parsed.pathname)?.[1];
        if (revision && String(meta.revisionId) !== revision) throw new Error('Songsterr returned a different tab revision.');
        const responses = {};
        if (Number.isSafeInteger(meta.revisionId) && Number.isSafeInteger(meta.songId)) {
          const videoUrl = `https://www.songsterr.com/api/video-points/${meta.songId}/${meta.revisionId}/list`;
          try {
            const response = await browser.webContents.session.fetch(videoUrl, { signal: controller.signal });
            if (response.ok) {
              const videos = await response.json();
              if (Array.isArray(videos)) responses[videoUrl] = videos;
            }
          } catch { /* Original audio is optional; local audio remains available. */ }
        }
        if (controller.signal.aborted) throw new Error('Songsterr loading stopped.');
        return { url, state: { meta: { current: meta } }, responses };
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('Songsterr did not load the tab. Please try again shortly.');
  } catch (error) {
    if (signal?.aborted) throw new Error('Songsterr operation cancelled.');
    if (Date.now() >= deadline) throw new Error('Songsterr took too long to load the tab. Please try again.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    close();
  }
}

module.exports = { readSongsterrPage };
