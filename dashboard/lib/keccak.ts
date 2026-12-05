import { bytesToHex, hexToBytes } from "@/lib/hex";

/**
 * Keccak-256 (the Ethereum hash) and what the public agent page derives from it: ENS namehashes,
 * checksummed addresses and the address of a secp256k1 public key. Written out here because the
 * dashboard has no web3 library.
 */
const MASK_64 = (1n << 64n) - 1n;
const RATE_BYTES = 136;
const RATE_LANES = RATE_BYTES / 8;
const ROUNDS = 24;
/** Rotation of each lane in the rho step, indexed x + 5y. */
const ROTATION = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const ROUND_CONSTANTS = roundConstants();

function roundConstants(): bigint[] {
  const constants: bigint[] = [];
  let lfsr = 1;
  for (let round = 0; round < ROUNDS; round++) {
    let constant = 0n;
    for (let j = 0; j < 7; j++) {
      const bit = lfsr & 1;
      lfsr = lfsr & 0x80 ? ((lfsr << 1) ^ 0x71) & 0xff : lfsr << 1;
      if (bit === 1) constant ^= 1n << BigInt((1 << j) - 1);
    }
    constants.push(constant);
  }
  return constants;
}

const rotl = (lane: bigint, by: number): bigint =>
  by === 0 ? lane : ((lane << BigInt(by)) | (lane >> BigInt(64 - by))) & MASK_64;

function permute(state: bigint[]): void {
  const at = (lanes: readonly bigint[], i: number): bigint => lanes[i] ?? 0n;
  for (const roundConstant of ROUND_CONSTANTS) {
    const column = [0, 1, 2, 3, 4].map((x) => at(state, x) ^ at(state, x + 5) ^ at(state, x + 10) ^ at(state, x + 15) ^ at(state, x + 20));
    const moved = new Array<bigint>(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      const d = at(column, (x + 4) % 5) ^ rotl(at(column, (x + 1) % 5), 1);
      for (let y = 0; y < 5; y++) {
        const i = x + 5 * y;
        moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(at(state, i) ^ d, ROTATION[i] ?? 0);
      }
    }
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        state[x + 5 * y] = at(moved, x + 5 * y) ^ (~at(moved, ((x + 1) % 5) + 5 * y) & MASK_64 & at(moved, ((x + 2) % 5) + 5 * y));
      }
    }
    state[0] = at(state, 0) ^ roundConstant;
  }
}

export function keccak256(data: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil((data.length + 1) / RATE_BYTES) * RATE_BYTES);
  padded.set(data);
  padded[data.length] = 0x01;
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;
  const state = new Array<bigint>(25).fill(0n);
  const view = new DataView(padded.buffer);
  for (let offset = 0; offset < padded.length; offset += RATE_BYTES) {
    for (let lane = 0; lane < RATE_LANES; lane++) {
      state[lane] = (state[lane] ?? 0n) ^ view.getBigUint64(offset + lane * 8, true);
    }
    permute(state);
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let lane = 0; lane < 4; lane++) {
    outView.setBigUint64(lane * 8, state[lane] ?? 0n, true);
  }
  return out;
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The ENS node of a normalised name, as 64 hex digits without 0x. */
export function namehash(name: string): string {
  let node: Uint8Array = new Uint8Array(32);
  for (const label of name === "" ? [] : name.split(".").reverse()) {
    const joined = new Uint8Array(64);
    joined.set(node);
    joined.set(keccak256(utf8(label)), 32);
    node = keccak256(joined);
  }
  return bytesToHex(node);
}

/** An address with its EIP-55 mixed-case checksum. */
export function checksumAddress(address: string): string {
  const digits = address.replace(/^0x/, "").toLowerCase();
  const hash = bytesToHex(keccak256(utf8(digits)));
  return `0x${Array.from(digits, (digit, i) => (Number.parseInt(hash[i] ?? "0", 16) >= 8 ? digit.toUpperCase() : digit)).join("")}`;
}

const SECP256K1_P = 2n ** 256n - 2n ** 32n - 977n;

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let power = base % modulus;
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * power) % modulus;
    power = (power * power) % modulus;
  }
  return result;
}

/**
 * The Ethereum address of a compressed secp256k1 public key (33 bytes: 02 or 03, then x).
 *
 * @throws Error when the key is not 33 bytes, has another prefix, or x is not on the curve.
 */
export function addressFromCompressedKey(publicKey: string): string {
  const bytes = hexToBytes(publicKey);
  const prefix = bytes[0];
  if (bytes.length !== 33 || (prefix !== 2 && prefix !== 3)) {
    throw new Error("expected a 33-byte compressed key starting with 02 or 03");
  }
  const x = BigInt(`0x${bytesToHex(bytes.slice(1))}`);
  const ySquared = (x ** 3n + 7n) % SECP256K1_P;
  // p ≡ 3 (mod 4), so a square root is the (p + 1) / 4 power.
  const root = modPow(ySquared, (SECP256K1_P + 1n) / 4n, SECP256K1_P);
  if (x >= SECP256K1_P || (root * root) % SECP256K1_P !== ySquared) {
    throw new Error("the key is not a point on secp256k1");
  }
  const y = (root & 1n) === BigInt(prefix & 1) ? root : SECP256K1_P - root;
  const uncompressed = hexToBytes(x.toString(16).padStart(64, "0") + y.toString(16).padStart(64, "0"));
  return checksumAddress(bytesToHex(keccak256(uncompressed).slice(12)));
}
