const fs = require('node:fs');
const path = require('node:path');
const {windowsTarget,linuxTarget,fetchUpdate,downloadUpdate,fileHash,launchUpdate} = require('./updates.cjs');

function registerUpdates({app,ipcMain,dialog,window,checkForUpdates,busy}) {
  let release, download, ready, installing = false;
  const target = !app.isPackaged || process.arch !== 'x64' ? null
    : process.platform === 'win32' ? windowsTarget(process.execPath,process.env,app.getName())
    : process.platform === 'linux' ? linuxTarget(process.execPath,process.env) : null;
  const cache = path.join(app.getPath('userData'),'updates');
  const root = target?.original ? path.dirname(target.original) : cache;
  const authorized = event => event.sender === window()?.webContents && event.senderFrame === event.sender.mainFrame;
  const remove = file => fs.rmSync(path.dirname(file),{recursive:true,force:true});
  app.on('before-quit',()=>{
    download?.abort();
    if (ready && !installing) remove(ready.file);
  });
  app.whenReady().then(async () => {
    if (!target) return;
    for (const entry of await fs.promises.readdir(cache,{withFileTypes:true}).catch(()=>[])) {
      if (!entry.isDirectory() || !/^feedforge-update-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
      const dir = path.join(cache,entry.name);
      try {
        if (Date.now() - (await fs.promises.stat(dir)).mtimeMs > 86400000)
          await fs.promises.rm(dir,{recursive:true,force:true});
      } catch { /* An installer can still be running. */ }
    }
  });
  ipcMain.handle('updates:check',async event=>{
    if (!authorized(event)) return null;
    const result = await checkForUpdates();
    if (!result.updateAvailable || !target || download || ready) return result;
    try {
      const key = fs.readFileSync(path.join(__dirname,'../update-public.pem'));
      release = await fetchUpdate(app.getVersion(),result.latestVersion,target.kind,key);
      return {...result,kind:target.kind};
    } catch {
      release = null;
      return result;
    }
  });
  ipcMain.handle('updates:cancel',event=>{
    if (authorized(event)) download?.abort();
  });
  ipcMain.handle('updates:download',async (event,version)=>{
    if (!authorized(event) || !release || release.version !== version || download || ready) return {error:'Check for updates again.'};
    download = new AbortController();
    try {
      const signal = AbortSignal.any([download.signal,AbortSignal.timeout(15*60*1000)]);
      const originalHash = target.original ? await fileHash(target.original) : null;
      const file = await downloadUpdate(release,root,signal,percent=>{
        if (!event.sender.isDestroyed()) event.sender.send('updates:progress',percent);
      });
      if (signal.aborted) { remove(file); signal.throwIfAborted(); }
      ready = {file,originalHash};
      return {ready:true};
    } catch (error) {
      if (download.signal.aborted) return {cancelled:true};
      return {error: ['EACCES','EPERM','EROFS'].includes(error.code)
        ? 'Cannot write the update here. Choose a writable folder or download manually.'
        : 'Could not download or verify this update. Try again or download manually.'};
    } finally { download = null; }
  });
  ipcMain.handle('updates:install',async (event,version)=>{
    if (!authorized(event) || !ready || installing || release.version !== version) return {error:'Update is not ready.'};
    const wait = {error:'Finish active jobs before restarting.',ready:true};
    if (busy()) return wait;
    installing = true;
    try {
      const answer = await dialog.showMessageBox(window(),{type:'question',buttons:['Cancel','Update and restart'],
        defaultId:0,cancelId:0,message:'Restart FeedForge to install ' + version + '?',
        detail:'Unsaved edits will be lost. Save any work before restarting.'});
      if (answer.response !== 1) { installing = false; return {ready:true}; }
      if (busy()) { installing = false; return wait; }
      await launchUpdate(target,release,ready.file,ready.originalHash,options=>app.relaunch(options));
      app.quit();
      return {ready:true};
    } catch {
      installing = false;
      const failed = ready;
      ready = null;
      try { remove(failed.file); } catch { /* A scanner may hold the file. */ }
      return {error:'Could not start the update. Try again or download manually.'};
    }
  });
  return () => installing;
}
module.exports = { registerUpdates };
