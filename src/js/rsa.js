/* ========== RSA Implementation (Browser, BigInt-based) ========== */

/**
 * Pure-JavaScript RSA implementation using native BigInt.
 * Supports key generation (1024/2048/4096 bit), encryption, decryption,
 * and hybrid RSA+AES encryption for large messages.
 *
 * NOTE: This is an educational / demo implementation.
 * For production use, prefer the Web Crypto API (SubtleCrypto).
 */
const RSA = (() => {

  // ─── Math Utilities ───

  /** Modular exponentiation: (base^exp) mod m */
  function modPow(base, exp, m) {
    base = BigInt(base) % m;
    let result = 1n;
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % m;
      base = (base * base) % m;
      exp >>= 1n;
    }
    return result;
  }

  /** Extended GCD → returns { g, x, y } such that a*x + b*y = g */
  function extGcd(a, b) {
    if (a === 0n) return { g: b, x: 0n, y: 1n };
    const { g, x, y } = extGcd(b % a, a);
    return { g, x: y - (b / a) * x, y: x };
  }

  /** Modular inverse of a mod m */
  function modInverse(a, m) {
    let { g, x } = extGcd(a % m, m);
    if (g !== 1n) throw new Error('Modular inverse does not exist');
    return ((x % m) + m) % m;
  }

  /** Generate a cryptographically random BigInt of `bits` length */
  function randomBigInt(bits) {
    const bytes = Math.ceil(bits / 8);
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    // Clear any bits above `bits` when it isn't a multiple of 8
    const extra = bytes * 8 - bits;
    arr[0] &= 0xFF >> extra;
    // Set the top two bits: the product of two such primes then has exactly
    // twice as many bits, so a "2048-bit" key really has a 2048-bit modulus
    const top = 0x80 >> extra;
    arr[0] |= top | (top >> 1);
    // Set bottom bit to ensure odd
    arr[bytes - 1] |= 0x01;
    let n = 0n;
    for (const b of arr) n = (n << 8n) | BigInt(b);
    return n;
  }

  /** Miller-Rabin primality test */
  function millerRabin(n, k = 20) {
    if (n < 2n) return false;
    if (n === 2n || n === 3n) return true;
    if (n % 2n === 0n) return false;

    // Write n-1 as 2^r · d
    let r = 0n, d = n - 1n;
    while (d % 2n === 0n) { d /= 2n; r++; }

    // Witness loop
    for (let i = 0; i < k; i++) {
      // random a in [2, n-2]
      let a = 2n;
      if (n > 4n) {
        const range = n - 4n;
        const bits = range.toString(2).length;
        do { a = randomBigInt(bits) % range + 2n; } while (a >= n - 1n);
      }
      let x = modPow(a, d, n);
      if (x === 1n || x === n - 1n) continue;
      let cont = false;
      for (let j = 0n; j < r - 1n; j++) {
        x = modPow(x, 2n, n);
        if (x === n - 1n) { cont = true; break; }
      }
      if (!cont) return false;
    }
    return true;
  }

  /**
   * Generate a probable prime of `bits` length. With `e`, skip primes where
   * p - 1 shares a factor with e, so e always has an inverse mod phi(n).
   */
  function generatePrime(bits, e = null) {
    while (true) {
      const candidate = randomBigInt(bits);
      if (e !== null && (candidate - 1n) % e === 0n) continue;  // e is prime
      if (hasSmallFactor(candidate)) continue;
      if (millerRabin(candidate, 20)) return candidate;
    }
  }

  /** The odd primes below 2000, for cheap trial division before Miller-Rabin. */
  const SMALL_PRIMES = (() => {
    const out = [];
    for (let n = 3; n < 2000; n += 2) {
      if (out.every((p) => p * p > n || n % p !== 0)) out.push(n);
    }
    return out.map(BigInt);
  })();

  /**
   * True when n has an odd prime factor below 2000 (other than being that prime). About nine
   * in ten random odd candidates do; a remainder check is far cheaper than Miller-Rabin's
   * first big modPow, so a 2048-bit key pair is generated several times faster.
   */
  function hasSmallFactor(n) {
    for (const p of SMALL_PRIMES) {
      if (n === p) return false;
      if (n % p === 0n) return true;
    }
    return false;
  }

  // ─── Key Generation ───

  /**
   * Generate an RSA key pair.
   * @param {number} bits — Key size (1024, 2048, 4096)
   * @returns {{ publicKey: { n: string, e: string }, privateKey: { n: string, d: string }, bitLength: number }}
   */
  function generateKeyPair(bits = 2048) {
    const halfBits = Math.floor(bits / 2);
    const e = 65537n;
    const p = generatePrime(halfBits, e);
    let q;
    do { q = generatePrime(halfBits, e); } while (q === p);

    const n = p * q;
    const phi = (p - 1n) * (q - 1n);
    const d = modInverse(e, phi);

    return {
      publicKey:  { n: n.toString(), e: e.toString() },
      privateKey: { n: n.toString(), d: d.toString() },
      bitLength: bits
    };
  }

  // ─── Encryption / Decryption (raw, for small data) ───

  /** Convert string → BigInt (via UTF-8 hex) */
  function stringToBigInt(str) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(str);
    let hex = '';
    for (const b of bytes) hex += b.toString(16).padStart(2, '0');
    return hex ? BigInt('0x' + hex) : 0n;   // BigInt('0x') throws for the empty string
  }

  /** Convert BigInt → string (via hex → UTF-8) */
  function bigIntToString(n, strict = false) {
    if (n === 0n) return '';                // the empty message, not a NUL character
    let hex = n.toString(16);
    if (hex.length % 2 !== 0) hex = '0' + hex;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: strict }).decode(bytes);
  }

  /**
   * RSA encrypt (raw) — plaintext must be smaller than n.
   * @param {string} plaintext
   * @param {{ n: string, e: string }} publicKey
   * @returns {string} ciphertext (decimal string)
   */
  function encrypt(plaintext, publicKey) {
    const n = BigInt(publicKey.n);
    const e = BigInt(publicKey.e);
    const m = stringToBigInt(plaintext);
    if (m >= n) throw new Error('Message too long for this key size. Use hybrid encryption.');
    const c = modPow(m, e, n);
    return c.toString();
  }

  /**
   * RSA decrypt (raw).
   * @param {string} ciphertext — decimal string
   * @param {{ n: string, d: string }} privateKey
   * @returns {string} plaintext
   */
  function decrypt(ciphertext, privateKey) {
    const n = BigInt(privateKey.n);
    const d = BigInt(privateKey.d);
    // A pasted ciphertext with a stray letter used to fail with BigInt's "Cannot convert ... to
    // a BigInt"; one from another key (c >= n) or a wrong private key decrypted to garbage text
    // that was shown as the message. Both are reported as errors now.
    let c;
    try {
      c = BigInt(String(ciphertext).trim());
    } catch (e) {
      throw new Error('Ciphertext must be a whole decimal number, as Encrypt produces.');
    }
    if (c < 0n || c >= n) throw new Error('Ciphertext is out of range for this key: it was made with a different key.');
    const m = modPow(c, d, n);
    try {
      return bigIntToString(m, true);
    } catch (e) {
      throw new Error("Wrong private key or damaged ciphertext: the result isn't valid text.");
    }
  }

  // ─── Hybrid RSA + AES (for arbitrarily large messages) ───

  /**
   * Generate a random AES key (hex string of 32 chars = 128-bit).
   */
  function generateAESKey() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Hybrid encrypt: AES-encrypts the message, then RSA-encrypts the AES key.
   * Requires CryptoJS to be loaded.
   * @param {string} plaintext
   * @param {{ n: string, e: string }} publicKey
   * @returns {{ encryptedKey: string, encryptedData: string }}
   */
  function hybridEncrypt(plaintext, publicKey) {
    if (typeof CryptoJS === 'undefined') throw new Error('CryptoJS is required for hybrid encryption');
    const aesKey = generateAESKey();
    const encryptedData = CryptoJS.AES.encrypt(plaintext, aesKey).toString();
    const encryptedKey = encrypt(aesKey, publicKey);
    return { encryptedKey, encryptedData };
  }

  /**
   * Hybrid decrypt: RSA-decrypts the AES key, then AES-decrypts the message.
   * @param {{ encryptedKey: string, encryptedData: string }} payload
   * @param {{ n: string, d: string }} privateKey
   * @returns {string} plaintext
   */
  function hybridDecrypt(payload, privateKey) {
    if (typeof CryptoJS === 'undefined') throw new Error('CryptoJS is required for hybrid decryption');
    const aesKey = decrypt(payload.encryptedKey, privateKey);
    const decrypted = CryptoJS.AES.decrypt(payload.encryptedData, aesKey).toString(CryptoJS.enc.Utf8);
    if (!decrypted) throw new Error('Decryption failed — wrong key or corrupted data');
    return decrypted;
  }

  // ─── PEM-like formatting helpers ───

  function formatPublicKeyPEM(pubKey) {
    const json = JSON.stringify(pubKey);
    const b64 = btoa(json);
    const lines = b64.match(/.{1,64}/g) || [b64];
    return `-----BEGIN RSA PUBLIC KEY-----\n${lines.join('\n')}\n-----END RSA PUBLIC KEY-----`;
  }

  function formatPrivateKeyPEM(privKey) {
    const json = JSON.stringify(privKey);
    const b64 = btoa(json);
    const lines = b64.match(/.{1,64}/g) || [b64];
    return `-----BEGIN RSA PRIVATE KEY-----\n${lines.join('\n')}\n-----END RSA PRIVATE KEY-----`;
  }

  // Reads a key written by formatPublicKeyPEM / formatPrivateKeyPEM, with a clear message
  // when the wrong one is pasted. Before, a private key in the public-key box failed with
  // atob's "string not correctly encoded", and a public key in the private-key box with
  // "Cannot convert undefined to a BigInt".
  function parseKeyPEM(pem, kind, fields) {
    const text = String(pem || '').trim();
    const other = kind === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC';
    if (text.includes(`-----BEGIN RSA ${other} KEY-----`)) {
      throw new Error(`This is an RSA ${other.toLowerCase()} key; paste the ${kind.toLowerCase()} key here`);
    }
    const b64 = text.replace(`-----BEGIN RSA ${kind} KEY-----`, '')
                    .replace(`-----END RSA ${kind} KEY-----`, '')
                    .replace(/\s/g, '');
    let key;
    try {
      key = JSON.parse(atob(b64));
    } catch {
      throw new Error(`Not a valid RSA ${kind.toLowerCase()} key (expected the text between the BEGIN and END lines)`);
    }
    for (const f of fields) {
      if (typeof key?.[f] !== 'string' || !/^\d+$/.test(key[f])) {
        throw new Error(`RSA ${kind.toLowerCase()} key is missing its "${f}" value`);
      }
    }
    const out = {};
    for (const f of fields) out[f] = key[f];
    return out;
  }

  function parsePublicKeyPEM(pem) {
    return parseKeyPEM(pem, 'PUBLIC', ['n', 'e']);
  }

  function parsePrivateKeyPEM(pem) {
    return parseKeyPEM(pem, 'PRIVATE', ['n', 'd']);
  }

  // ─── Public API ───
  return {
    generateKeyPair,
    encrypt,
    decrypt,
    hybridEncrypt,
    hybridDecrypt,
    formatPublicKeyPEM,
    formatPrivateKeyPEM,
    parsePublicKeyPEM,
    parsePrivateKeyPEM,
    // exposed for testing
    modPow,
    randomBigInt,
    millerRabin,
    generatePrime,
    hasSmallFactor
  };

})();
