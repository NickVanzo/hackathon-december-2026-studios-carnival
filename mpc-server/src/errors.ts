/**
 * Extracts a human-readable message from an unknown thrown value, for logs only.
 *
 * @param err - Any thrown value.
 * @returns The error's message, or the stringified value when it is not an `Error`.
 */
export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}
