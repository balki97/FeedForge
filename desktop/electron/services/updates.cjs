const fs = require('node:fs');
const path = require('node:path');
const { createHash, verify } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const releases = 'https://github.com/balki97/FeedForge/releases';
const product = 'com.feedforge.app';
const stable = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;
const platformFor = kind => kind === 'appimage' ? 'linux-x64' : 'win32-x64';
const filename = (version, kind) => kind === 'appimage' ? 'FeedForge-' + version + '.AppImage'
  : 'FeedForge.' + (kind === 'installed' ? 'Setup.' : '') + version + '.exe';
const invalid = () => { throw Error('Update verification failed. Your copy of FeedForge has not changed.'); };

function windowsTarget(exe, env, name) {
  const original = env.PORTABLE_EXECUTABLE_FILE;
  if (original) {
    if (!path.isAbsolute(original) || path.extname(original).toLowerCase() !== '.exe' ||
        path.dirname(original).toLowerCase() !== env.PORTABLE_EXECUTABLE_DIR?.toLowerCase() ||
        !fs.existsSync(original) || fs.lstatSync(original).isSymbolicLink()) return null;
    return {kind:'portable', original};
  }
  if (fs.existsSync(path.join(path.dirname(exe), 'Uninstall ' + name + '.exe'))) return {kind:'installed'};
  return null;
}

function linuxTarget(exe, {APPIMAGE:original, APPDIR}) {
  if (!original || !APPDIR || !path.isAbsolute(original) || !path.isAbsolute(APPDIR) ||
      !exe.startsWith(APPDIR + '/') || !/\.AppImage$/i.test(original)) return null;
  try {
    const stat = fs.lstatSync(original);
    if (!stat.isFile() || stat.uid !== process.getuid() || !(stat.mode & 0o100)) return null;
    fs.accessSync(path.dirname(original), fs.constants.W_OK);
    return {kind:'appimage',original};
  } catch { return null; }
}

function readUpdate(envelope, key, current, version, kind) {
  if (typeof envelope?.payload !== 'string' || typeof envelope.signature !== 'string' ||
      !verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature,'base64'))) invalid();
  const info = JSON.parse(envelope.payload);
  if (info.product !== product || info.platform !== platformFor(kind) || !stable.test(current) ||
      !stable.test(version) || version !== info.version || !['installed','portable','appimage'].includes(kind)) invalid();
  const parts = current.split('.');
  if (!(version.split('.').map((n,i)=>Number(n)-Number(parts[i])).find(n=>n!==0) > 0)) invalid();
  const asset = info.assets?.[kind];
  if (!asset || asset.name !== filename(version,kind) || !Number.isSafeInteger(asset.size) ||
      asset.size < 1 || asset.size > 1024 ** 3 || !/^[0-9a-f]{64}$/.test(asset.sha256)) invalid();
  return {name:asset.name, size:asset.size, sha256:asset.sha256, version, kind};
}

async function fetchUpdate(current, version, kind, key, request = fetch) {
  if (!stable.test(version)) invalid();
  const response = await request(releases + '/download/v' + version + '/feedforge-' + platformFor(kind) + '.json',
    {signal:AbortSignal.timeout(15000), cache:'no-store'});
  if (!response.ok) throw Error('Update information is unavailable.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 32768) invalid();
    chunks.push(chunk);
  }
  return readUpdate(JSON.parse(Buffer.concat(chunks).toString()),key,current,version,kind);
}

async function downloadUpdate(asset, root, signal, progress, request = fetch) {
  const response = await request(releases + '/download/v' + asset.version + '/' + asset.name, {signal});
  if (!response.ok) throw Error('The update could not be downloaded. Please try again.');
  await fs.promises.mkdir(root,{recursive:true});
  const folder = await fs.promises.mkdtemp(path.join(root,'feedforge-update-'));
  const file = path.join(folder,asset.name);
  try {
    const hash = createHash('sha256');
    let size = 0, last = -1;
    await pipeline(response.body, async function* (source) {
      for await (const chunk of source) {
        size += chunk.length;
        if (size > asset.size) invalid();
        hash.update(chunk);
        const percent = Math.floor(size * 100 / asset.size);
        if (percent !== last) progress(last = percent);
        yield chunk;
      }
    }, fs.createWriteStream(file,{flags:'wx'}), {signal});
    if (size !== asset.size || hash.digest('hex') !== asset.sha256) invalid();
    return file;
  } catch (error) {
    await fs.promises.rm(folder,{recursive:true,force:true});
    throw error;
  }
}

async function fileHash(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// The NSIS portable launcher holds its EXE open until Electron exits.
// Keep the replacement on the same volume. Paths never become script text.
const swapPortable = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:FF_ORIGINAL
$source = $env:FF_DOWNLOAD
$backup = $source + '.previous'
$replaced = $false
function Get-FeedForgeDigest($file) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
  finally { $stream.Dispose(); $sha.Dispose() }
}
try {
  $appProcess = $null
  try { $appProcess = [Diagnostics.Process]::GetProcessById([int]$env:FF_PID) } catch [ArgumentException] {}
  if ($appProcess -and !$appProcess.WaitForExit(60000)) { throw 'FeedForge is still running.' }
  if ((Get-FeedForgeDigest $source) -ne $env:FF_EXPECTED) { throw 'Download changed.' }
  if ((Get-FeedForgeDigest $target) -ne $env:FF_ORIGINAL_HASH) { throw 'Original changed.' }
  for ($attempt=0; $attempt -lt 120; $attempt++) {
    try { [IO.File]::Replace($source,$target,$backup); $replaced=$true; break }
    catch [IO.IOException] { [Threading.Thread]::Sleep(250) }
  }
  if (!$replaced) { throw 'The portable file is in use.' }
  foreach ($name in 'FF_SWAP','FF_ORIGINAL','FF_DOWNLOAD','FF_EXPECTED','FF_ORIGINAL_HASH','FF_PID') {
    [Environment]::SetEnvironmentVariable($name,$null)
  }
  [void][Diagnostics.Process]::Start($target)
  try { [IO.File]::Delete($backup); [IO.Directory]::Delete([IO.Path]::GetDirectoryName($source)) } catch {}
} catch {
  if ($replaced -and [IO.File]::Exists($backup)) { [IO.File]::Replace($backup,$target,$null) }
  [void][Reflection.Assembly]::LoadWithPartialName('PresentationFramework')
  [void][Windows.MessageBox]::Show('Could not update the portable copy. Close other copies of FeedForge and try again.','FeedForge')
  exit 1
}
`;

async function replaceAppImage(original, file, originalHash, relaunch) {
  const stat = await fs.promises.lstat(original);
  if (!stat.isFile() || stat.uid !== process.getuid() || await fileHash(original) !== originalHash) invalid();
  await fs.promises.chmod(file,stat.mode & 0o755);
  // Linux keeps the mounted inode alive while the pathname changes atomically.
  const backup = file + '.previous';
  await fs.promises.link(original,backup);
  await fs.promises.rename(file,original);
  try {
    relaunch({execPath:original,args:[]});
  } catch (error) {
    await fs.promises.rename(backup,original);
    throw error;
  }
  await fs.promises.unlink(backup).catch(()=>{});
  await fs.promises.rmdir(path.dirname(file)).catch(()=>{});
}

async function launchUpdate(target, asset, file, originalHash, relaunch) {
  if (await fileHash(file) !== asset.sha256) invalid();
  if (target.kind === 'appimage') return replaceAppImage(target.original,file,originalHash,relaunch);
  const options = {detached:true,stdio:'ignore',windowsHide:true,cwd:path.dirname(file)};
  let child;
  if (target.kind === 'portable') {
    const env = {...process.env, FF_SWAP:swapPortable, FF_ORIGINAL:target.original, FF_DOWNLOAD:file, FF_EXPECTED:asset.sha256,
      FF_ORIGINAL_HASH:originalHash, FF_PID:String(process.pid)};
    for (const name of Object.keys(env)) if (name.startsWith('PORTABLE_EXECUTABLE_')) delete env[name];
    // Keep the helper out of both the launcher extraction and download directories.
    // PowerShell can exit without running -Command when spawned directly as a
    // detached process. Let a hidden cmd host it with a fixed command line.
    const command = '""%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -Command "& ([scriptblock]::Create($env:FF_SWAP))""';
    child = spawn(path.join(process.env.SystemRoot,'System32','cmd.exe'),
      ['/d','/s','/c',command], {...options,windowsVerbatimArguments:true,env,cwd:path.dirname(target.original)});
  } else {
    child = spawn(file,['/S','--updated','--force-run','--currentuser'],options);
  }
  await once(child,'spawn');
  child.unref();
}

module.exports = {windowsTarget, linuxTarget, readUpdate, fetchUpdate, downloadUpdate, fileHash, launchUpdate, filename, product, stable};
