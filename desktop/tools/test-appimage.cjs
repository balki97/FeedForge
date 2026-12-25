// Run on the Linux builder against the exact signed release asset.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {linuxTarget,fetchUpdate,downloadUpdate,launchUpdate,fileHash} = require('../electron/services/updates.cjs');
const version = require('../package.json').version;
const release = path.resolve(__dirname,'../../release');
const key = fs.readFileSync(path.resolve(__dirname,'../electron/update-public.pem'));

if (!process.versions.electron) {
  const cwd = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'appimage-test-'));
  execFileSync(require('electron'),['--no-sandbox',__filename],{cwd,stdio:'inherit',timeout:60000});
  // The replacement runtime extracts AppRun only, avoiding a FUSE requirement.
  for(let i=0;i<200;i++){
    if(fs.existsSync(path.join(cwd,'squashfs-root/AppRun'))) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
  }
  assert(fs.existsSync(path.join(cwd,'squashfs-root/AppRun')),'Updated AppImage did not relaunch');
  console.log('Verified AppImage replacement and restart');
} else {
  const {app} = require('electron');
  app.whenReady().then(async()=>{
    const original = path.resolve('My FeedForge.AppImage');
    fs.writeFileSync(original,'old version',{mode:0o755});
    const target = linuxTarget('/mnt/app/feedforge',{APPIMAGE:original,APPDIR:'/mnt/app'});
    assert.equal(target.kind,'appimage');
    const request = async url=>new Response(require('node:stream').Readable.toWeb(
      fs.createReadStream(path.join(release,path.basename(url)))));
    const asset = await fetchUpdate('2.1.5',version,'appimage',key,request);
    const getFile = ()=>downloadUpdate(asset,process.cwd(),new AbortController().signal,()=>{},request);
    const hash = await fileHash(original);
    const file = await getFile();
    await assert.rejects(launchUpdate(target,asset,file,'wrong',()=>{}));
    assert.equal(await fileHash(original),hash);
    await launchUpdate(target,asset,file,hash,options=>{
      assert.equal(options.execPath,original);
      app.relaunch({...options,args:['--appimage-extract','AppRun']});
    });
    assert.equal(await fileHash(original),asset.sha256);
    fs.accessSync(original,fs.constants.X_OK);
    app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
