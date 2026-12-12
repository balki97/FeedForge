const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { _electron: electron } = require("playwright-core");
const { version } = require("../package.json");

const executable = {
  win32: "win-unpacked/FeedForge.exe",
  darwin: "mac-arm64/FeedForge.app/Contents/MacOS/FeedForge",
  linux: "linux-unpacked/feedforge"
};

test("packaged workbench opens and preserves edits across Songsterr shortcuts", { timeout: 90000 }, async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "feedforge-smoke-"));
  let app;
  t.after(async () => {
    if (app) await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });
  app = await electron.launch({
    executablePath: process.env.FEEDFORGE_TEST_EXE || path.resolve(__dirname, "../../release", executable[process.platform]),
    args: [`--user-data-dir=${profile}`]
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const nav = page.getByRole("navigation", { name: "FeedForge sections" });
  const home = nav.getByRole("button", { name: "Workbench" });
  const sources = page.getByRole("group", { name: "Create a FeedPak" });
  await page.getByText(`v${version}`, { exact: true }).waitFor();
  assert(await page.locator(".mast-brand img").evaluate(img => img.decode().then(() => img.naturalWidth > 0)));
  await sources.getByRole("button", { name: "Convert files" }).click();
  await page.getByRole("heading", { name: "Convert files", exact: true }).waitFor();
  await home.click();

  // Only replace the external analysis request. Input, IPC and the editor use the shipping app.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("songsterr:analyze");
    ipcMain.handle("songsterr:analyze", (_event, url) => {
      const title = new URL(url).pathname.slice(1);
      return {
        url, song_id: title, title, artist: "Artist", album: "Album", selected_part_id: 1,
        tracks: [{ partId: 1, supported: true, isGuitar: true, title: "Lead" }]
      };
    });
  });
  await sources.getByRole("button", { name: "Create from Songsterr" }).click();
  await page.getByRole("textbox", { name: "Songsterr tab links" }).fill("https://example.test/Alpha\nhttps://example.test/Beta");
  await page.getByRole("button", { name: "Read links" }).click();
  const title = page.getByRole("textbox", { name: "Song title", exact: true });
  await title.fill("Edited");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+BracketRight");
  assert.equal(await title.inputValue(), "Edited}");
  await page.locator(".song-batch button").first().focus();
  await page.keyboard.press("Shift+BracketLeft");
  assert.equal(await title.inputValue(), "Beta");
  await page.keyboard.press("Shift+BracketRight");
  assert.equal(await title.inputValue(), "Edited}");
  await home.click();
  await page.keyboard.press("Shift+BracketRight");
  await sources.getByRole("button", { name: "Create from Songsterr" }).click();
  assert.equal(await title.inputValue(), "Edited}");
  assert.deepEqual(errors, []);
});
