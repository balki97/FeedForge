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
      this.webContents = {
        setWindowOpenHandler: handler => { this.openHandler = handler; },
        executeJavaScript: async () => JSON.stringify({meta:{current:meta},account:{secret:'must not be forwarded'}}),
        session: { fetch: async () => ({ok:true,json:async()=>[{videoId:'example'}]}) },
      };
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

test('deadline also cancels a pending optional video request', async () => {
  const mock = fixture();
  mock.BrowserWindow.prototype.loadURL = async function () {
    this.webContents.session.fetch = (_, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true});
    });
  };
  await assert.rejects(readSongsterrPage(url, {...mock,timeoutMs:20}), /too long/);
  assert.equal(mock.instances[0].closed, true);
});
