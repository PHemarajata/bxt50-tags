const fs = require('fs'), { webcrypto: c } = require('crypto');
const [,, inPath, outPath, keyPath] = process.argv;
(async () => {
  let key = fs.existsSync(keyPath) ? fs.readFileSync(keyPath, 'utf8').trim() : Buffer.from(c.getRandomValues(new Uint8Array(16))).toString('base64url');
  fs.writeFileSync(keyPath, key);
  const ck = await c.subtle.importKey('raw', Buffer.from(key, 'base64url'), 'AES-GCM', false, ['encrypt']);
  const iv = c.getRandomValues(new Uint8Array(12));
  const ct = await c.subtle.encrypt({ name: 'AES-GCM', iv }, ck, fs.readFileSync(inPath));
  const id = new Date().toISOString();
  fs.writeFileSync(outPath, JSON.stringify({ id, iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') }));
  console.log('encrypted', id);
})();
