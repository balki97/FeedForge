const {test} = require('node:test');
const assert = require('node:assert/strict');
const {generateKeyPairSync} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {signRelease} = require('../tools/sign-windows-update.cjs');
const {filename,fetchUpdate,readUpdate,downloadUpdate,windowsTarget} = require('../desktop/electron/services/updates.cjs');

test('signed updates bind the release version, copy type, size and contents',async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'feedforge-tests-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  const version='2.1.5';
  for (const kind of ['installed','portable']) await fs.writeFile(path.join(dir,filename(version,kind)),kind);
  await signRelease(dir,version,privateKey);
  const envelope = JSON.parse(await fs.readFile(path.join(dir,'feedforge-win32-x64.json')));
  const read = (e,current='2.1.4',v=version)=>readUpdate(e,publicKey,current,v,'portable');
  assert.throws(()=>read({...envelope,payload:envelope.payload+' '}));
  assert.throws(()=>read(envelope,version));
  assert.throws(()=>read(envelope,'2.1.6'));
  assert.throws(()=>read(envelope,'2.1.4','2.1.7'));
  for (const kind of ['installed','portable']) {
    const asset=await fetchUpdate('2.1.4',version,kind,publicKey,async url=>{
      assert.equal(url,'https://github.com/balki97/FeedForge/releases/download/v2.1.5/feedforge-win32-x64.json');
      return Response.json(envelope);
    });
    const controller = new AbortController();
    const progress=[];
    const get = body=>downloadUpdate(asset,dir,controller.signal,p=>progress.push(p),async url=>{
      assert(url.endsWith('/'+filename(version,kind)));
      return new Response(body);
    });
    const file=await get(kind);
    assert.equal(await fs.readFile(file,'utf8'),kind);
    assert.equal(progress.at(-1),100);
    const before=await fs.readdir(dir);
    for(const bad of [kind.toUpperCase(),kind.slice(1),kind+'x']) await assert.rejects(get(bad));
    controller.abort();
    await assert.rejects(get(kind));
    assert.deepEqual(await fs.readdir(dir),before);
  }
});
test('portable launcher takes precedence over installed copy and unpacked builds stay manual',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ff-target-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const exe=path.join(dir,'FeedForge.exe');
  assert.equal(windowsTarget(exe,{},'FeedForge'),null);
  await fs.writeFile(path.join(dir,'Uninstall FeedForge.exe'),'');
  assert.equal(windowsTarget(exe,{},'FeedForge').kind,'installed');
  const original=path.join(dir,'My portable app.exe');
  await fs.writeFile(original,'');
  assert.deepEqual(windowsTarget(exe,{PORTABLE_EXECUTABLE_FILE:original,PORTABLE_EXECUTABLE_DIR:dir},'FeedForge'),{kind:'portable',original});
});
