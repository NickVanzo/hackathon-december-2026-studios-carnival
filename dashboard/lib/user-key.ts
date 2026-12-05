import { bytesToHex, hexToBytes } from "@/lib/hex";

export const USER_KEY_DERIVATION_MESSAGE =
  "MPC Wallet: derive my user key share encryption key (v1)";

const X25519_PKCS8_PREFIX = hexToBytes("302e020100300506032b656e04220420");
const SIGNATURE_BYTES = 65;
const X25519_PUBLIC_KEY_BYTES = 32;

/**
 * Derives the X25519 public key that the owner's user share is encrypted to.
 *
 * The SHA-256 of the 65-byte signature is the 32-byte X25519 private key. WebCrypto derives the
 * public key from it.
 *
 * @param signatureHex - 0x-prefixed signature over USER_KEY_DERIVATION_MESSAGE.
 * @returns The public key as 64 lowercase hex characters.
 * @throws Error when the signature is not 65 bytes or WebCrypto rejects the key.
 */
export async function deriveUserEncryptionPublicKey(signatureHex: string): Promise<string> {
  const signature = hexToBytes(signatureHex);
  if (signature.length !== SIGNATURE_BYTES) {
    throw new Error(`Expected a 65-byte signature, got ${signature.length} bytes`);
  }
  const privateKeyBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", signature));
  const pkcs8 = new Uint8Array([...X25519_PKCS8_PREFIX, ...privateKeyBytes]);
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "X25519" },
    true,
    ["deriveBits"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", privateKey);
  return publicKeyHexFromJwkX(jwk.x);
}

function publicKeyHexFromJwkX(x: string | undefined): string {
  if (x === undefined) {
    throw new Error("WebCrypto did not export the X25519 public key (jwk.x)");
  }
  const bytes = base64UrlToBytes(x);
  if (bytes.length !== X25519_PUBLIC_KEY_BYTES) {
    throw new Error(`Expected a 32-byte X25519 public key, got ${bytes.length} bytes`);
  }
  return bytesToHex(bytes);
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}
