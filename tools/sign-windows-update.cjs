const {sign, createPublicKey} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {product, stable, filename, fileHash} = require('../desktop/electron/services/updates.cjs');

async function signRelease(root, version, key) {
  if (!stable.test(version)) throw Error('Expected a stable release version');
  const assets = {};
  for (const kind of ['installed','portable']) {
    const name = filename(version,kind);
    const file = path.join(root,name);
    const {size} = await fs.promises.stat(file);
    if (!size) throw Error('Empty release file');
    assets[kind] = {name,size,sha256:await fileHash(file)};
  }
  const payload = JSON.stringify({product,platform:'win32-x64',version,assets});
  const signature = sign(null,Buffer.from(payload),key).toString('base64');
  await fs.promises.writeFile(path.join(root,'feedforge-win32-x64.json'),JSON.stringify({payload,signature}));
}

if (require.main === module) {
  const key = process.env.FEEDFORGE_UPDATE_KEY;
  const publicKey = fs.readFileSync(path.join(__dirname,'../desktop/electron/update-public.pem'),'utf8');
  if (!key || createPublicKey(key).export({format:'pem',type:'spki'}).trim() !== publicKey.trim())
    throw Error('Missing or mismatched release signing key');
  signRelease(process.argv[2],process.argv[3].replace(/^v/,''),key).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports = {signRelease};
