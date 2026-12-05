import { isRecord } from "@/lib/guards";

/**
 * Turns anything thrown by fetch, MetaMask or WebCrypto into a line of text for the UI.
 *
 * MetaMask rejections are plain `{ code, message }` objects rather than Error instances, so the
 * code is appended to them when present.
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (isRecord(error)) {
    const message = error["message"];
    const code = error["code"];
    if (typeof message === "string") {
      return typeof code === "number" || typeof code === "string"
        ? `${message} (code ${code})`
        : message;
    }
  }
  return String(error);
}
