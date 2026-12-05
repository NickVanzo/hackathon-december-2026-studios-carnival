const HEX_PATTERN = /^[0-9a-fA-F]*$/;

/** Encodes UTF-8 text as a 0x-prefixed hex string, the form MetaMask expects for personal_sign. */
export function utf8ToHex(text: string): string {
  return `0x${bytesToHex(new TextEncoder().encode(text))}`;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Decodes a hex string, with or without a 0x prefix.
 *
 * @throws Error when the input has an odd number of digits or contains non-hex characters.
 */
export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const digits = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (digits.length % 2 !== 0 || !HEX_PATTERN.test(digits)) {
    throw new Error(`Invalid hex string (${digits.length} digits after 0x prefix)`);
  }
  return Uint8Array.from(digits.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
