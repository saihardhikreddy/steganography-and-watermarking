/* ========================================================================
   WebCrypto — Production-grade cryptography using the Web Crypto API
   ========================================================================
   Uses: RSA-OAEP (2048-bit), AES-GCM (256-bit), SHA-256
   This module coexists with the educational BigInt RSA in rsa.js.
   All operations are async and use window.crypto.subtle.
   ======================================================================== */

const WebCrypto = (() => {

  const subtle = window.crypto.subtle;

  // ═══════════════════════════════════════════════════════════════════════
  //  RSA-OAEP Key Generation (2048-bit, SHA-256)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Generate an RSA-OAEP key pair using the Web Crypto API.
   * @param {number} modulusLength — Key size in bits (default: 2048)
   * @returns {Promise<{publicKey: CryptoKey, privateKey: CryptoKey}>}
   */
  async function generateRSAKeyPair(modulusLength = 2048) {
    const keyPair = await subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength,
        publicExponent: new Uint8Array([1, 0, 1]), // 65537
        hash: 'SHA-256'
      },
      true,  // extractable — needed for export
      ['encrypt', 'decrypt']
    );
    return keyPair;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  RSA Key Export / Import (PEM format)
  // ═══════════════════════════════════════════════════════════════════════

  /** Convert an ArrayBuffer to a Base64 string.
   * 32 KB at a time: one String.fromCharCode per chunk instead of one string append per byte,
   * which made exporting an encrypted multi-megabyte file crawl. (A single call over the whole
   * buffer would overflow the call stack, hence the chunks.) */
  function ab2b64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  /** Convert a Base64 string to an ArrayBuffer */
  function b642ab(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  /**
   * Export an RSA public key to PEM (SPKI format).
   * @param {CryptoKey} publicKey
   * @returns {Promise<string>} PEM string
   */
  async function exportPublicKeyPEM(publicKey) {
    const exported = await subtle.exportKey('spki', publicKey);
    const b64 = ab2b64(exported);
    const lines = b64.match(/.{1,64}/g) || [b64];
    return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
  }

  /**
   * Export an RSA private key to PEM (PKCS8 format).
   * @param {CryptoKey} privateKey
   * @returns {Promise<string>} PEM string
   */
  async function exportPrivateKeyPEM(privateKey) {
    const exported = await subtle.exportKey('pkcs8', privateKey);
    const b64 = ab2b64(exported);
    const lines = b64.match(/.{1,64}/g) || [b64];
    return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
  }

  /**
   * The DER bytes inside a PEM key, or an Error that says what was pasted instead.
   * A swapped key, a key from the educational RSA tab or stray text used to fail inside atob()
   * with "Invalid character", which told the user nothing.
   * @param {string} pem
   * @param {'PUBLIC'|'PRIVATE'} kind
   */
  function pemToBuffer(pem, kind) {
    const text = String(pem || '').trim();
    const want = kind.toLowerCase();
    const other = kind === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC';
    if (!text) throw new Error(`Paste a ${want} key first`);
    if (text.includes(`-----BEGIN ${other} KEY-----`)) {
      throw new Error(`This is a ${other.toLowerCase()} key; paste the ${want} key here`);
    }
    if (/-----BEGIN RSA (PUBLIC|PRIVATE) KEY-----/.test(text)) {
      throw new Error('This key comes from the educational RSA tool and does not work with Web Crypto; '
        + `paste a Web Crypto ${want} key (BEGIN ${kind} KEY)`);
    }
    const b64 = text.replace(`-----BEGIN ${kind} KEY-----`, '')
                    .replace(`-----END ${kind} KEY-----`, '')
                    .replace(/\s/g, '');
    try {
      return b642ab(b64);
    } catch {
      throw new Error(`Not a valid ${want} key (expected the text between the BEGIN and END lines)`);
    }
  }

  async function importKeyPEM(pem, kind, format, usages) {
    const buffer = pemToBuffer(pem, kind);
    try {
      return await subtle.importKey(format, buffer, { name: 'RSA-OAEP', hash: 'SHA-256' }, true, usages);
    } catch {
      throw new Error(`Not a valid RSA ${kind.toLowerCase()} key (it may be cut short or altered)`);
    }
  }

  /**
   * Import an RSA public key from PEM (SPKI format).
   * @param {string} pem
   * @returns {Promise<CryptoKey>}
   */
  async function importPublicKeyPEM(pem) {
    return importKeyPEM(pem, 'PUBLIC', 'spki', ['encrypt']);
  }

  /**
   * Import an RSA private key from PEM (PKCS8 format).
   * @param {string} pem
   * @returns {Promise<CryptoKey>}
   */
  async function importPrivateKeyPEM(pem) {
    return importKeyPEM(pem, 'PRIVATE', 'pkcs8', ['decrypt']);
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  RSA-OAEP Encrypt / Decrypt (for small data only — max ~190 bytes)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * RSA-OAEP encrypt a small message.
   * @param {string} plaintext
   * @param {CryptoKey} publicKey
   * @returns {Promise<string>} Base64 ciphertext
   */
  async function rsaEncrypt(plaintext, publicKey) {
    const encoded = new TextEncoder().encode(plaintext);
    // OAEP with SHA-256 leaves k - 2*32 - 2 bytes for the message (190 for a 2048-bit key).
    // Past that, Web Crypto only says "OperationError", often with an empty message.
    const max = publicKey.algorithm.modulusLength / 8 - 66;
    if (encoded.length > max) {
      throw new Error(`RSA-OAEP fits at most ${max} bytes with this key and this message is ${encoded.length}; `
        + 'use Hybrid encryption for longer messages');
    }
    const encrypted = await subtle.encrypt(
      { name: 'RSA-OAEP' },
      publicKey,
      encoded
    );
    return ab2b64(encrypted);
  }

  /**
   * RSA-OAEP decrypt a small message.
   * @param {string} ciphertextB64 — Base64 encoded ciphertext
   * @param {CryptoKey} privateKey
   * @returns {Promise<string>} plaintext
   */
  async function rsaDecrypt(ciphertextB64, privateKey) {
    const buffer = base64Field(ciphertextB64, 'The ciphertext');
    let decrypted;
    try {
      decrypted = await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, buffer);
    } catch {
      throw new Error(WRONG_KEY);
    }
    return new TextDecoder().decode(decrypted);
  }

  // Web Crypto reports a wrong key, a changed ciphertext and a cut-short one all as a bare
  // "OperationError" (an empty message in Chrome), which left "Decryption failed — " on screen.
  const WRONG_KEY = 'Wrong private key, or the ciphertext was changed or cut short';

  /** Base64 text as an ArrayBuffer, or an Error naming the field that isn't Base64. */
  function base64Field(value, what) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${what} is missing`);
    try {
      return b642ab(value.replace(/\s/g, ''));
    } catch {
      throw new Error(`${what} is not valid Base64`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  AES-GCM (256-bit key, random 12-byte IV)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Generate a random AES-GCM 256-bit key.
   * @returns {Promise<CryptoKey>}
   */
  async function generateAESKey() {
    return subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,  // extractable
      ['encrypt', 'decrypt']
    );
  }

  /**
   * AES-GCM encrypt.
   * @param {string} plaintext
   * @param {CryptoKey} aesKey
   * @returns {Promise<{ciphertext: string, iv: string}>} Base64 encoded
   */
  async function aesEncrypt(plaintext, aesKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit IV
    const encoded = new TextEncoder().encode(plaintext);
    const encrypted = await subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encoded
    );
    return {
      ciphertext: ab2b64(encrypted),
      iv: ab2b64(iv)
    };
  }

  /**
   * AES-GCM decrypt.
   * @param {string} ciphertextB64
   * @param {string} ivB64
   * @param {CryptoKey} aesKey
   * @returns {Promise<string>} plaintext
   */
  async function aesDecrypt(ciphertextB64, ivB64, aesKey) {
    const cipherBuffer = b642ab(ciphertextB64);
    const iv = new Uint8Array(b642ab(ivB64));
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      cipherBuffer
    );
    return new TextDecoder().decode(decrypted);
  }

  /**
   * Export an AES key as raw bytes (for RSA wrapping).
   * @param {CryptoKey} aesKey
   * @returns {Promise<ArrayBuffer>}
   */
  async function exportAESKey(aesKey) {
    return subtle.exportKey('raw', aesKey);
  }

  /**
   * Import raw bytes as an AES-GCM key.
   * @param {ArrayBuffer} rawKey
   * @returns {Promise<CryptoKey>}
   */
  async function importAESKey(rawKey) {
    return subtle.importKey(
      'raw', rawKey,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Hybrid Encryption (RSA-OAEP + AES-GCM)
  //  — Encrypts large messages of any length —
  //
  //  Flow:
  //    Sender: Generate AES key → AES-GCM encrypt message → RSA-OAEP
  //            encrypt AES key → package as JSON
  //    Receiver: RSA-OAEP decrypt AES key → AES-GCM decrypt message
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Hybrid encrypt: AES-GCM encrypts the message, RSA-OAEP encrypts the AES key.
   * @param {string} plaintext
   * @param {CryptoKey} rsaPublicKey
   * @returns {Promise<object>} JSON-serializable package
   */
  async function hybridEncrypt(plaintext, rsaPublicKey) {
    // 1) Generate a random AES-256-GCM key
    const aesKey = await generateAESKey();

    // 2) Encrypt the message with AES-GCM
    const { ciphertext, iv } = await aesEncrypt(plaintext, aesKey);

    // 3) Export the AES key and encrypt it with RSA-OAEP
    const rawAESKey = await exportAESKey(aesKey);
    const encryptedKey = await subtle.encrypt(
      { name: 'RSA-OAEP' },
      rsaPublicKey,
      rawAESKey
    );

    return {
      mode: 'webcrypto-hybrid',
      encryptedKey: ab2b64(encryptedKey),
      ciphertext,
      iv,
      algorithm: 'RSA-OAEP + AES-256-GCM',
      hash: 'SHA-256'
    };
  }

  /**
   * Hybrid decrypt: RSA-OAEP decrypts the AES key, then AES-GCM decrypts the message.
   * @param {object} payload — { encryptedKey, ciphertext, iv }
   * @param {CryptoKey} rsaPrivateKey
   * @returns {Promise<string>} plaintext
   */
  async function hybridDecrypt(payload, rsaPrivateKey) {
    if (!payload || typeof payload !== 'object') throw new Error('Not a hybrid package (expected the JSON from Hybrid encrypt)');
    // 1) Decrypt the AES key with RSA-OAEP
    const encKeyBuffer = base64Field(payload.encryptedKey, 'The package\'s encryptedKey');
    const cipherBuffer = base64Field(payload.ciphertext, 'The package\'s ciphertext');
    const iv = new Uint8Array(base64Field(payload.iv, 'The package\'s iv'));
    let rawAESKey;
    try {
      rawAESKey = await subtle.decrypt({ name: 'RSA-OAEP' }, rsaPrivateKey, encKeyBuffer);
    } catch {
      throw new Error('Wrong private key, or the package\'s encryptedKey was changed');
    }

    // 2) Import the raw AES key
    const aesKey = await importAESKey(rawAESKey);

    // 3) Decrypt the message with AES-GCM, which also checks it wasn't altered
    let decrypted;
    try {
      decrypted = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipherBuffer);
    } catch {
      throw new Error('The message was changed or cut short (its AES-GCM tag does not match)');
    }
    return new TextDecoder().decode(decrypted);
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  File Encryption (AES-GCM + RSA-OAEP for Key Wrapping)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Encrypt a binary file (ArrayBuffer).
   * Packages encrypted AES key, IV, and data into a single ArrayBuffer payload.
   * Format: [2 bytes: EncKeyLength] [EncKey] [12 bytes: IV] [Encrypted File Data]
   */
  async function encryptFile(fileBuffer, rsaPublicKey) {
    const aesKey = await generateAESKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    
    // Encrypt the file data
    const encryptedData = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, fileBuffer);
    
    // Export and wrap the AES key
    const rawAESKey = await exportAESKey(aesKey);
    const encryptedKey = await subtle.encrypt({ name: 'RSA-OAEP' }, rsaPublicKey, rawAESKey);
    
    // Package it
    const encKeyLen = encryptedKey.byteLength;
    const pkg = new Uint8Array(2 + encKeyLen + 12 + encryptedData.byteLength);
    pkg[0] = (encKeyLen >> 8) & 0xFF;
    pkg[1] = encKeyLen & 0xFF;
    pkg.set(new Uint8Array(encryptedKey), 2);
    pkg.set(iv, 2 + encKeyLen);
    pkg.set(new Uint8Array(encryptedData), 2 + encKeyLen + 12);
    
    return pkg.buffer;
  }

  /**
   * Decrypt a binary file package.
   */
  async function decryptFile(pkgBuffer, rsaPrivateKey) {
    const pkg = new Uint8Array(pkgBuffer);
    if (pkg.length < 2) throw new Error("Invalid file package format.");
    
    const encKeyLen = (pkg[0] << 8) | pkg[1];
    if (pkg.length < 2 + encKeyLen + 12) throw new Error("File package is corrupted or truncated.");
    
    const encryptedKey = pkg.slice(2, 2 + encKeyLen);
    const iv = pkg.slice(2 + encKeyLen, 2 + encKeyLen + 12);
    const encryptedData = pkg.slice(2 + encKeyLen + 12);
    
    // Unwrap the AES key
    const rawAESKey = await subtle.decrypt({ name: 'RSA-OAEP' }, rsaPrivateKey, encryptedKey);
    const aesKey = await importAESKey(rawAESKey);
    
    // Decrypt the file
    const decryptedData = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, encryptedData);
    return decryptedData;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Digital Signatures (RSA-PSS + SHA-256)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Generate an RSA-PSS key pair for signing/verification.
   * @param {number} modulusLength
   * @returns {Promise<CryptoKeyPair>}
   */
  async function generateSigningKeyPair(modulusLength = 2048) {
    return subtle.generateKey(
      {
        name: 'RSA-PSS',
        modulusLength,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
      },
      true,
      ['sign', 'verify']
    );
  }

  /**
   * Sign a message with RSA-PSS.
   * @param {string} message
   * @param {CryptoKey} privateKey — RSA-PSS private key
   * @returns {Promise<string>} Base64 signature
   */
  async function sign(message, privateKey) {
    const encoded = new TextEncoder().encode(message);
    const signature = await subtle.sign(
      { name: 'RSA-PSS', saltLength: 32 },
      privateKey,
      encoded
    );
    return ab2b64(signature);
  }

  /**
   * Verify a message signature with RSA-PSS.
   * @param {string} message
   * @param {string} signatureB64
   * @param {CryptoKey} publicKey — RSA-PSS public key
   * @returns {Promise<boolean>}
   */
  async function verify(message, signatureB64, publicKey) {
    const encoded = new TextEncoder().encode(message);
    const sigBuffer = b642ab(signatureB64);
    return subtle.verify(
      { name: 'RSA-PSS', saltLength: 32 },
      publicKey,
      sigBuffer,
      encoded
    );
  }

  /**
   * Export a signing public key to PEM (SPKI).
   * @param {CryptoKey} publicKey
   * @returns {Promise<string>}
   */
  async function exportSigningPublicKeyPEM(publicKey) {
    const exported = await subtle.exportKey('spki', publicKey);
    const b64 = ab2b64(exported);
    const lines = b64.match(/.{1,64}/g) || [b64];
    return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  SHA-256 Integrity Hashing
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Compute SHA-256 hash of a string.
   * @param {string} message
   * @returns {Promise<string>} hex digest
   */
  async function sha256(message) {
    const encoded = new TextEncoder().encode(message);
    const hashBuffer = await subtle.digest('SHA-256', encoded);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Compute SHA-256 hash of an ArrayBuffer (e.g. file contents).
   * @param {ArrayBuffer} buffer
   * @returns {Promise<string>} hex digest
   */
  async function sha256Buffer(buffer) {
    const hashBuffer = await subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Utility: Timing wrapper for performance measurement
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Run an async function and measure its execution time.
   * @param {Function} fn — async function
   * @returns {Promise<{result: any, elapsed: number}>} elapsed in ms
   */
  async function timed(fn) {
    const start = performance.now();
    const result = await fn();
    const elapsed = performance.now() - start;
    return { result, elapsed };
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  Public API
  // ═══════════════════════════════════════════════════════════════════════

  return {
    // RSA-OAEP key management
    generateRSAKeyPair,
    exportPublicKeyPEM,
    exportPrivateKeyPEM,
    importPublicKeyPEM,
    importPrivateKeyPEM,

    // RSA-OAEP encrypt/decrypt (small data)
    rsaEncrypt,
    rsaDecrypt,

    // AES-GCM
    generateAESKey,
    aesEncrypt,
    aesDecrypt,
    exportAESKey,
    importAESKey,

    // Hybrid RSA-OAEP + AES-GCM
    hybridEncrypt,
    hybridDecrypt,
    
    // File Encryption
    encryptFile,
    decryptFile,

    // Digital signatures (RSA-PSS)
    generateSigningKeyPair,
    sign,
    verify,
    exportSigningPublicKeyPEM,

    // SHA-256
    sha256,
    sha256Buffer,

    // Utilities
    timed,
    ab2b64,
    b642ab
  };

})();
