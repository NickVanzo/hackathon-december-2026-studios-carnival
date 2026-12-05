import dkls, { type Message } from '@silencelaboratories/dkls-wasm-ll-node';
import { hexToBytes, type Hex } from 'viem';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { AGENT_PARTY, CHAIN_PATH, SERVER_PARTY } from '#src/constants.ts';
import { runDkg } from '#src/mpc/dkg.ts';
import { fromWire, toWire, type WireMessage } from '#src/mpc/wire.ts';
import { DklsRunner, ProtocolError } from '#src/signing/dkls-runner.ts';

const { SignSession, Keyshare } = dkls;
const DIGEST: Hex = `0x${'cd'.repeat(32)}`;
const GARBAGE: WireMessage = {
  from: AGENT_PARTY,
  to: SERVER_PARTY,
  payload: Buffer.from('not a dkls message').toString('base64'),
};
const TIMEOUT_MS = 30_000;

type Opened = { session: Uint8Array; serverMsg1: WireMessage; serverMsg2: WireMessage };
type Advanced = { session: Uint8Array; serverMsg3: WireMessage; serverMsg4: WireMessage };
type Scalars = { r: Uint8Array; s: Uint8Array };

let serverShare: Uint8Array;
let agentShare: Uint8Array;

function onlyMessage(messages: Message[]): WireMessage {
  const [message] = messages;
  if (messages.length !== 1 || message === undefined) {
    throw new Error('expected exactly one message');
  }
  return toWire(message);
}

/** Runs start, presign and finalize through the runner, with party 1 computed in the test. */
async function signOnce(runner: DklsRunner): Promise<Scalars> {
  const agent = new SignSession(Keyshare.fromBytes(agentShare), CHAIN_PATH);
  const agentMsg1 = toWire(agent.createFirstMessage());
  const opened = await runner.run<Opened>('start', { share: serverShare, agentMsg1 });
  const agentMsg2 = onlyMessage(agent.handleMessages([fromWire(opened.serverMsg1)]));
  const agentMsg3 = onlyMessage(agent.handleMessages([fromWire(opened.serverMsg2)]));
  const advanced = await runner.run<Advanced>('presign', {
    session: opened.session,
    agentMsg2,
    agentMsg3,
    digest: DIGEST,
  });
  agent.handleMessages([fromWire(advanced.serverMsg3)]);
  const agentMsg4 = toWire(agent.lastMessage(hexToBytes(DIGEST)));
  return runner.run<Scalars>('finalize', { session: advanced.session, agentMsg4 });
}

describe('DklsRunner', () => {
  beforeAll(() => {
    const shares = runDkg().shares;
    const [server, agent] = [shares[SERVER_PARTY], shares[AGENT_PARTY]];
    if (server === undefined || agent === undefined) {
      throw new Error('DKG produced no shares for the server or agent party');
    }
    serverShare = server;
    agentShare = agent;
  });

  let runner: DklsRunner;

  afterEach(async () => {
    await runner.close();
  });

  it(
    'rejects a garbage presign with ProtocolError and still completes a fresh signing',
    async () => {
      runner = new DklsRunner();
      const agent = new SignSession(Keyshare.fromBytes(agentShare), CHAIN_PATH);
      const agentMsg1 = toWire(agent.createFirstMessage());
      const opened = await runner.run<Opened>('start', { share: serverShare, agentMsg1 });

      const garbage = runner.run<Advanced>('presign', {
        session: opened.session,
        agentMsg2: GARBAGE,
        agentMsg3: GARBAGE,
        digest: DIGEST,
      });
      await expect(garbage).rejects.toBeInstanceOf(ProtocolError);

      const signed = await signOnce(runner);
      expect(signed.r).toHaveLength(32);
      expect(signed.s).toHaveLength(32);
    },
    TIMEOUT_MS,
  );

  it(
    'rejects a start message that is not a DKLs message with ProtocolError',
    async () => {
      runner = new DklsRunner();
      await expect(
        runner.run<Opened>('start', { share: serverShare, agentMsg1: GARBAGE }),
      ).rejects.toBeInstanceOf(ProtocolError);
    },
    TIMEOUT_MS,
  );

  it('rejects rounds requested after close', async () => {
    runner = new DklsRunner();
    await runner.close();
    await expect(runner.run<Scalars>('finalize', {})).rejects.toThrow('closed');
  });

  it('rejects an unknown operation with ProtocolError', async () => {
    runner = new DklsRunner();
    await expect(runner.run('nope', {})).rejects.toBeInstanceOf(ProtocolError);
  });
});
