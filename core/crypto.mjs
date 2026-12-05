// ---------------------------------------------------------------------------
// AES-128 HLS decryption.
//
// Scope, per the brief: only METHOD=AES-128 with the default identity
// KEYFORMAT is supported. SAMPLE-AES and every non-identity KEYFORMAT are DRM
// and are refused upstream by core/classify.mjs — nothing here touches keys for
// EME/Widevine/PlayReady/FairPlay or talks to a licence server.
//
// IV rules:
//   * If the segment's KEY tag carries an IV attribute, that is the IV.
//   * Otherwise the IV is the segment's media sequence number expressed as a
//     128-bit big-endian integer.
//
// The IV is passed to WebCrypto as a Uint8Array slice (never as a bare
// ArrayBuffer over a larger buffer, which is a classic off-by-N bug).
// ---------------------------------------------------------------------------

import { hexToBytes } from "./bytes.mjs";

/**
 * Build the 16-byte IV for a segment.
 * @param {string|undefined} explicitIv hex string from the IV= attribute (0x…)
 * @param {number} sequence       media sequence number of the segment
 */
export function segmentIv(explicitIv, sequence) {
  if (explicitIv) {
    const hex = String(explicitIv).replace(/^0x/i, "");
    // WebCrypto requires exactly 16 bytes; left-pad short IVs per the spec's
    // 128-bit big-endian reading rather than throwing.
    return hexToBytes(hex.padStart(32, "0"), 16);
  }
  const iv = new Uint8Array(16);
  // 128-bit big-endian: the sequence number occupies the low 4 bytes.
  const seq = Number(sequence) || 0;
  iv[12] = (seq >>> 24) & 0xff;
  iv[13] = (seq >>> 16) & 0xff;
  iv[14] = (seq >>> 8) & 0xff;
  iv[15] = seq & 0xff;
  return iv;
}

/**
 * Decrypt one AES-128-CBC segment.
 *
 * @param {Uint8Array} data      ciphertext (a multiple of 16 bytes)
 * @param {Uint8Array} keyBytes  the 16-byte key
 * @param {Uint8Array} iv        16-byte IV
 * @param {Crypto} [cryptoImpl]  defaults to globalThis.crypto
 */
export async function decryptAes128(data, keyBytes, iv, cryptoImpl) {
  if (keyBytes.length !== 16) {
    throw new Error(`AES-128 key must be 16 bytes, got ${keyBytes.length}`);
  }
  if (iv.length !== 16) {
    throw new Error(`AES IV must be 16 bytes, got ${iv.length}`);
  }
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new Error(`ciphertext length ${data.length} is not a positive multiple of 16`);
  }
  const subtle = (cryptoImpl || globalThis.crypto).subtle;
  const key = await subtle.importKey("raw", keyBytes, { name: "AES-CBC" }, false, ["decrypt"]);
  const plain = await subtle.decrypt(
    { name: "AES-CBC", iv: iv.slice(0, 16) },
    key,
    data
  );
  return new Uint8Array(plain);
}
