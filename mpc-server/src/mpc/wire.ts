import dkls, { type Message } from '@silencelaboratories/dkls-wasm-ll-node';
import { z } from 'zod';

import { PARTIES } from '#src/constants.ts';

const { Message: MessageClass } = dkls;

const MAX_PAYLOAD_CHARS = 200_000;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export type WireMessage = {
  from: number;
  to: number | null;
  payload: string;
};

/** Validates a wire message received over HTTP. `to: null` marks a broadcast. */
export const wireMessageSchema = z.object({
  from: z
    .int()
    .min(0)
    .max(PARTIES - 1),
  to: z
    .int()
    .min(0)
    .max(PARTIES - 1)
    .nullable(),
  payload: z.string().min(1).max(MAX_PAYLOAD_CHARS).regex(BASE64_PATTERN, 'payload must be base64'),
});

/**
 * Converts a DKLs23 message into its JSON-safe wire form.
 *
 * @param message - A message produced by a keygen or sign session.
 * @returns The sender, recipient (`null` for broadcast) and base64-encoded payload.
 */
export function toWire(message: Message): WireMessage {
  return {
    from: message.from_id,
    to: message.to_id ?? null,
    payload: Buffer.from(message.payload).toString('base64'),
  };
}

/**
 * Rebuilds a DKLs23 message from its wire form. The input must already satisfy
 * {@link wireMessageSchema}.
 *
 * @param wire - A validated wire message.
 * @returns A message ready to pass to a session's `handleMessages`.
 */
export function fromWire(wire: WireMessage): Message {
  const payload = Buffer.from(wire.payload, 'base64');
  return new MessageClass(payload, wire.from, wire.to ?? undefined);
}
