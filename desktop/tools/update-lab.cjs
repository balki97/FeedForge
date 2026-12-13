/* Windows integration test. Build isolated NSIS and portable applications using
   the shipping renderer and updater, with a temporary key and local responses. */
const fs = require('node:fs');
const path = require('node:path');
const {generateKeyPairSync, randomBytes} = require('node:crypto');
const {execFileSync,spawn} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');
const {signRelease} = require('../../tools/sign-windows-update.cjs');
const {filename,fileHash} = require('../electron/services/updates.cjs');
const assert = require('node:assert/strict');
const desktop = path.resolve(__dirname,'..');
fs.mkdirSync(path.resolve(desktop,'../outputs'),{recursive:true});
const lab = fs.mkdtempSync(path.resolve(desktop,'../outputs/update-lab-'));
const product = 'FeedForgeLab' + randomBytes(4).toString('hex');
const current = require('../package.json').version;
const next = current.replace(/\d+$/,n=>String(Number(n)+1));
const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const installed = path.join(process.env.LOCALAPPDATA,'Programs',product);
const portable = path.join(lab,'My Portable Player.exe');
const builder = require.resolve('electron-builder/cli.js');

function build(version) {
  const dir = path.join(lab,version);
  fs.mkdirSync(dir);
  for (const item of ['electron','desktop-dist']) fs.cpSync(path.join(desktop,item),path.join(dir,item),{recursive:true});
  fs.mkdirSync(path.join(dir,'assets'));
  fs.copyFileSync(path.join(desktop,'assets/feedforge.png'),path.join(dir,'assets/feedforge.png'));
  fs.writeFileSync(path.join(dir,'electron/update-public.pem'),publicKey.export({type:'spki',format:'pem'}));
  fs.writeFileSync(path.join(dir,'electron/test.cjs'),
    'const lab='+JSON.stringify(lab)+', next='+JSON.stringify(next)+';\n'+
    fs.readFileSync(path.join(__dirname,'update-lab-entry.cjs'),'utf8'));
  const pkg = {name:product,version,main:'electron/test.cjs',description:'Local update test',author:'FeedForge',
    build:{appId:'org.feedforge.lab.'+product,productName:product,compression:'store',
      electronVersion:require('electron/package.json').version,
      win:{target:['portable','nsis'],signExecutable:false},
      nsis:{createDesktopShortcut:false,createStartMenuShortcut:false,artifactName:filename(version,'installed')},
      portable:{unpackDirName:product+'-'+version,artifactName:filename(version,'portable')}}};
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(pkg));
  execFileSync(process.execPath,[builder,'--win','--publish','never'],{cwd:dir,stdio:'inherit'});
}
async function run() {
  console.log('Test directory',lab,product);
  build(current);
  build(next);
  await signRelease(path.join(lab,next,'dist'),next,privateKey);
  const source = path.join(lab,current,'dist');
  for (const kind of ['portable','installed']) {
    if (kind==='portable') fs.copyFileSync(path.join(source,filename(current,kind)),portable);
    else execFileSync(path.join(source,filename(current,kind)),['/S','--currentuser','/D='+installed],{windowsHide:true});
    const file = kind==='portable'?portable:path.join(installed,product+'.exe');
    assert(fs.existsSync(file),file);
    const proc = spawn(file,[],{windowsHide:true,stdio:'ignore'});
    proc.unref();
    const report = path.join(lab,kind+'.json');
    for (let i=0;i<180 && !fs.existsSync(report);i++) await delay(500);
    const result = JSON.parse(fs.readFileSync(report));
    assert.equal(result.version,next);
    assert.equal(result.setting,'preserved');
    assert.equal(result.file.toLowerCase(),file.toLowerCase());
    if(kind==='portable') assert.equal(await fileHash(file),await fileHash(path.join(lab,next,'dist',filename(next,kind))));
    console.log(kind,'upgrade passed',result);
    await delay(2000);
  }
}
if(process.platform!=='win32') throw Error('Run on Windows');
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  const uninstaller=path.join(installed,'Uninstall '+product+'.exe');
  if(fs.existsSync(uninstaller)) execFileSync(uninstaller,['/S'],{windowsHide:true});
});
