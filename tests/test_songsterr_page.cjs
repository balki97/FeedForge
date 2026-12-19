const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readSongsterrPage } = require('../desktop/electron/services/songsterr-page.cjs');

const url = 'https://www.songsterr.com/a/wsa/example-tab-s8080432/r10546606';
function fixture(meta = { songId: 8080432, revisionId: 10546606 }) {
  const instances = [];
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.closed = false;
      instances.push(this);
      this.webContents = Object.assign(new (require('node:events').EventEmitter)(), {
        getUserAgent: () => 'Mozilla/5.0 FeedForge/2.1.4 Chrome/150 Electron/43 Safari/537.36',
        setUserAgent: value => { this.agent = value; },
        setWindowOpenHandler: handler => { this.openHandler = handler; },
        mainFrame: {executeJavaScript: async () => JSON.stringify({meta:{current:meta},account:{secret:'must not be forwarded'}})},
        session: {
          setUserAgent: value => { this.sessionAgent = value; },
          fetch: async () => ({ok:true,json:async()=>[{videoId:'example'}]}),
        },
      });
    }
    async loadURL(value) { this.url = value; }
    isDestroyed() { return this.closed; }
    destroy() { this.closed = true; }
  }
  return { BrowserWindow, instances };
}

test('passes only the requested song metadata and video list; isolates and closes browser', async () => {
  const mock = fixture();
  const result = await readSongsterrPage(url, mock);
  assert.equal(result.url, url);
  assert.equal(result.state.meta.current.songId, 8080432);
  assert.equal(result.state.account, undefined);
  assert.equal(Object.values(result.responses)[0][0].videoId, 'example');
  const win = mock.instances[0];
  assert.equal(win.agent,'Mozilla/5.0 Chrome/150 Electron/43 Safari/537.36');
  assert.equal(win.sessionAgent,win.agent);
  assert.equal(win.closed, true);
  assert.equal(win.options.webPreferences.nodeIntegration, false);
  assert.equal(win.options.webPreferences.sandbox, true);
  assert.equal(win.openHandler().action, 'deny');
});

test('rejects other hosts before opening browser', async () => {
  const mock = fixture();
  await assert.rejects(readSongsterrPage('https://example.com/a/wsa/song-s1', mock), /HTTPS Songsterr/);
  assert.equal(mock.instances.length, 0);
});

test('rejects a different song or revision and closes browser', async () => {
  for (const meta of [{songId:19,revisionId:10546606},{songId:8080432,revisionId:1}]) {
    const mock = fixture(meta);
    await assert.rejects(readSongsterrPage(url, mock), /different/);
    assert.equal(mock.instances[0].closed, true);
  }
});

test('cancellation closes browser and stops metadata loading', async () => {
  const mock = fixture();
  const controller = new AbortController();
  mock.BrowserWindow.prototype.loadURL = async function () { controller.abort(); };
  await assert.rejects(readSongsterrPage(url, {...mock,signal:controller.signal}), /cancelled/);
  assert.equal(mock.instances[0].closed, true);
});

test('reads the chart at DOM readiness even when subresources never finish', async () => {
  const mock = fixture();
  mock.BrowserWindow.prototype.loadURL = function () {
    this.webContents.emit('dom-ready');
    return new Promise(()=>{});
  };
  const page = await readSongsterrPage(url, {...mock,timeoutMs:500});
  assert.equal(page.state.meta.current.songId,8080432);
  assert.equal(mock.instances[0].closed,true);
});

test('retries once if navigation stalls before the document arrives', async () => {
  const mock = fixture();
  let attempts = 0;
  mock.BrowserWindow.prototype.loadURL = async function () {
    if (++attempts === 1) return new Promise(()=>{});
  };
  const result = await readSongsterrPage(url,{...mock,timeoutMs:200});
  assert.equal(result.state.meta.current.songId,8080432);
  assert.equal(attempts,2);
});

test('a denied tab reports the response instead of waiting or retrying', async () => {
  const mock = fixture();
  let attempts = 0;
  mock.BrowserWindow.prototype.loadURL = async function () {
    attempts++;
    this.webContents.mainFrame.executeJavaScript = async () => null;
    this.webContents.emit('did-navigate',{},url,403);
  };
  await assert.rejects(readSongsterrPage(url,{...mock,timeoutMs:500}),/HTTP 403/);
  assert.equal(attempts,1);
  assert.equal(mock.instances[0].closed,true);
});

test('a stalled navigation still has a deadline and closes the window', async () => {
  const mock = fixture();
  mock.BrowserWindow.prototype.loadURL = () => new Promise(()=>{});
  await assert.rejects(readSongsterrPage(url, {...mock,timeoutMs:30}), /too long/);
  assert.equal(mock.instances[0].closed,true);
});

test('a null video list means local audio without another request', async () => {
  const mock = fixture();
  mock.BrowserWindow.prototype.loadURL = async function () {
    this.webContents.session.fetch = async () => Response.json(null);
  };
  const page = await readSongsterrPage(url,mock);
  assert.deepEqual(Object.values(page.responses),[[]]);
});

test('optional video timeout preserves the chart and prevents a duplicate lookup', async () => {
  const mock = fixture();
  mock.BrowserWindow.prototype.loadURL = async function () {
    this.webContents.session.fetch = (_, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true});
    });
  };
  const page = await readSongsterrPage(url, {...mock,videoTimeoutMs:20});
  assert.equal(page.state.meta.current.songId,8080432);
  assert.deepEqual(Object.values(page.responses),[[]]);
  assert.equal(mock.instances[0].closed, true);
});

test('user cancellation still wins during optional video loading', async () => {
  const mock = fixture();
  const controller = new AbortController();
  mock.BrowserWindow.prototype.loadURL = async function () {
    this.webContents.session.fetch = async () => {
      queueMicrotask(()=>controller.abort());
      return new Promise(()=>{});
    };
  };
  await assert.rejects(readSongsterrPage(url,{...mock,signal:controller.signal}),/cancelled/);
  assert.equal(mock.instances[0].closed,true);
});
