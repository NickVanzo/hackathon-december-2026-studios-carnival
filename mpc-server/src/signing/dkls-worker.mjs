import { parentPort } from 'node:worker_threads';

import dkls from '@silencelaboratories/dkls-wasm-ll-node';

const { Keyshare, Message, SignSession } = dkls;
const CHAIN_PATH = 'm';

const OPERATIONS = { start, presign, finalize };

parentPort.on('message', ({ id, op, args }) => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker_threads has no targetOrigin
  parentPort.postMessage(runOperation(id, op, args));
});

function runOperation(id, op, args) {
  if (!Object.hasOwn(OPERATIONS, op)) {
    return { id, ok: false };
  }
  try {
    return { id, ok: true, result: OPERATIONS[op](args) };
  } catch {
    return { id, ok: false };
  }
}

function start({ share, agentMsg1 }) {
  const signing = new SignSession(Keyshare.fromBytes(share), CHAIN_PATH);
  const serverMsg1 = signing.createFirstMessage();
  const serverMsg2 = single(signing.handleMessages([fromWire(agentMsg1)]));
  const session = signing.toBytes();
  signing.free();
  return { session, serverMsg1: toWire(serverMsg1), serverMsg2: toWire(serverMsg2) };
}

function presign({ session, agentMsg2, agentMsg3, digest }) {
  const signing = SignSession.fromBytes(session);
  const serverMsg3 = single(signing.handleMessages([fromWire(agentMsg2)]));
  none(signing.handleMessages([fromWire(agentMsg3)]));
  const serverMsg4 = signing.lastMessage(Buffer.from(digest.slice(2), 'hex'));
  const next = signing.toBytes();
  signing.free();
  return { session: next, serverMsg3: toWire(serverMsg3), serverMsg4: toWire(serverMsg4) };
}

function finalize({ session, agentMsg4 }) {
  const signing = SignSession.fromBytes(session);
  const parts = signing.combine([fromWire(agentMsg4)]);
  const [r, s] = parts;
  if (parts.length !== 2 || !(r instanceof Uint8Array) || !(s instanceof Uint8Array)) {
    throw new Error('combine did not return [r, s]');
  }
  return { r, s };
}

function single(messages) {
  if (messages.length !== 1) {
    throw new Error(`expected exactly one message, got ${messages.length}`);
  }
  return messages[0];
}

function none(messages) {
  if (messages.length !== 0) {
    throw new Error(`expected no messages, got ${messages.length}`);
  }
}

function toWire(message) {
  return {
    from: message.from_id,
    to: message.to_id ?? null,
    payload: Buffer.from(message.payload).toString('base64'),
  };
}

function fromWire(wire) {
  return new Message(Buffer.from(wire.payload, 'base64'), wire.from, wire.to ?? undefined);
}
