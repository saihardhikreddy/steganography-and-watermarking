// Run with: npm test (node --test tests/rsa.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../src/js/rsa.js', import.meta.url), 'utf8');
const ctx = { crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, BigInt };
vm.runInNewContext(`${src}\nthis.RSA = RSA;`, ctx);
const { RSA } = ctx;

const bitLength = (n) => BigInt(n).toString(2).length;

test('random numbers have exactly the requested bit length and are odd', () => {
  for (const bits of [16, 61, 256, 512]) {
    for (let i = 0; i < 50; i++) {
      const n = RSA.randomBigInt(bits);
      assert.equal(bitLength(n), bits);
      assert.equal(n % 2n, 1n);
    }
  }
});

test('the modulus has the full key size', () => {
  for (let i = 0; i < 5; i++) {
    assert.equal(bitLength(RSA.generateKeyPair(512).publicKey.n), 512);
  }
});

test('primes avoid p = 1 mod e', () => {
  for (let i = 0; i < 20; i++) {
    const p = RSA.generatePrime(24, 3n);
    assert.notEqual((p - 1n) % 3n, 0n);
    assert.ok(RSA.millerRabin(p));
  }
});

test('encrypt then decrypt round-trips UTF-8 text', () => {
  const { publicKey, privateKey } = RSA.generateKeyPair(512);
  for (const msg of ['', 'hello', 'नमस्ते 🔐', 'a'.repeat(40)]) {
    assert.equal(RSA.decrypt(RSA.encrypt(msg, publicKey), privateKey), msg);
  }
});

test('decrypt reports a bad ciphertext or the wrong key instead of showing garbage', () => {
  const a = RSA.generateKeyPair(512), b = RSA.generateKeyPair(512);
  const c = RSA.encrypt('meet at noon', a.publicKey);
  assert.equal(RSA.decrypt(` ${c}\n`, a.privateKey), 'meet at noon');   // pasted with whitespace
  assert.throws(() => RSA.decrypt(c + 'x', a.privateKey), /whole decimal number/);
  assert.throws(() => RSA.decrypt('-5', a.privateKey), /out of range/);
  assert.throws(() => RSA.decrypt(BigInt(a.publicKey.n).toString(), a.privateKey), /out of range/);
  // Another key pair's private key: almost always not valid UTF-8 (or out of range).
  let rejected = 0;
  for (let i = 0; i < 5; i++) {
    const ci = RSA.encrypt('meet at noon ' + i, a.publicKey);
    try { RSA.decrypt(ci, b.privateKey); } catch { rejected++; }
  }
  assert.ok(rejected >= 4, `only ${rejected} of 5 wrong-key decryptions were refused`);
});

test('PEM helpers round-trip keys', () => {
  const { publicKey, privateKey } = RSA.generateKeyPair(512);
  assert.deepEqual({ ...RSA.parsePublicKeyPEM(RSA.formatPublicKeyPEM(publicKey)) }, { ...publicKey });
  assert.deepEqual({ ...RSA.parsePrivateKeyPEM(RSA.formatPrivateKeyPEM(privateKey)) }, { ...privateKey });
});

test('the pages load the same scripts that are tested here', () => {
  // src/html/assets/ holds the copies the site actually serves.
  for (const name of ['rsa', 'stego', 'storage', 'ui', 'watermark', 'webcrypto']) {
    const tested = readFileSync(new URL(`../src/js/${name}.js`, import.meta.url), 'utf8');
    const served = readFileSync(new URL(`../src/html/assets/${name}.js`, import.meta.url), 'utf8');
    assert.equal(served, tested, `src/html/assets/${name}.js differs from src/js/${name}.js`);
  }
});

test('pasting the wrong kind of key gives a clear message', () => {
  const { publicKey, privateKey } = RSA.generateKeyPair(512);
  const pub = RSA.formatPublicKeyPEM(publicKey);
  const priv = RSA.formatPrivateKeyPEM(privateKey);
  assert.throws(() => RSA.parsePublicKeyPEM(priv), /private key; paste the public key here/);
  assert.throws(() => RSA.parsePrivateKeyPEM(pub), /public key; paste the private key here/);
  assert.throws(() => RSA.parsePublicKeyPEM('hello there'), /Not a valid RSA public key/);
  // Well-formed but missing a value, e.g. hand-edited.
  const noD = `-----BEGIN RSA PRIVATE KEY-----\n${btoa(JSON.stringify({ n: '35' }))}\n-----END RSA PRIVATE KEY-----`;
  assert.throws(() => RSA.parsePrivateKeyPEM(noD), /missing its "d" value/);
  // The bare base64 body still works, and only the key's own fields come back.
  const body = btoa(JSON.stringify({ ...publicKey, extra: 'x' }));
  assert.deepEqual({ ...RSA.parsePublicKeyPEM(body) }, { ...publicKey });
});

test('trial division rejects exactly the numbers with a small odd prime factor', () => {
  const isPrime = (n) => { for (let p = 2n; p * p <= n; p++) if (n % p === 0n) return false; return n > 1n; };
  for (let n = 3n; n < 30000n; n += 2n) {
    // a small prime itself, or a number with no factor below 2000, passes on to Miller-Rabin
    const expected = !isPrime(n) && [...Array(1000).keys()].some((k) => {
      const p = BigInt(2 * k + 3);
      return p < 2000n && n % p === 0n;
    });
    assert.equal(RSA.hasSmallFactor(n), expected, String(n));
  }
  assert.equal(RSA.hasSmallFactor(1999n), false);           // the largest prime in the table
  assert.equal(RSA.hasSmallFactor(1999n * 2003n), true);
  assert.equal(RSA.hasSmallFactor(2003n * 2011n), false);   // both factors past the table
});

test('generated primes are still prime', () => {
  for (let i = 0; i < 20; i++) {
    const p = RSA.generatePrime(24);
    for (let d = 2n; d * d <= p; d++) assert.notEqual(p % d, 0n, `${p} divisible by ${d}`);
  }
});
