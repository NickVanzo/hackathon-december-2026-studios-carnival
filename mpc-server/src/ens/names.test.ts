import { decodeFunctionData, toHex } from 'viem';
import type { Address } from 'viem';
import { packetToBytes } from 'viem/ens';
import { describe, expect, it } from 'vitest';

import {
  agentCode,
  agentContext,
  agentName,
  encodeRecordCalls,
  labelName,
  parseLabel,
  resolverAbi,
} from '#src/ens/names.ts';

const WALLET_ID = '3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b';
const AGENT: Address = '0x1111111111111111111111111111111111111111';
const OWNER: Address = '0x2222222222222222222222222222222222222222';
const VAULT: Address = '0x3333333333333333333333333333333333333333';

describe('parseLabel', () => {
  it.each([
    ['alice', 'alice'],
    ['Alice', 'alice'],
    ['  bob-42 ', 'bob-42'],
    ['abc', 'abc'],
    ['a'.repeat(32), 'a'.repeat(32)],
  ])('accepts %j as %j', (raw, expected) => {
    expect(parseLabel(raw)).toBe(expected);
  });

  it.each([
    ['too short', 'ab'],
    ['too long', 'a'.repeat(33)],
    ['two labels', 'alice.bob'],
    ['a leading hyphen', '-alice'],
    ['a trailing hyphen', 'alice-'],
    ['an underscore', 'al_ice'],
    ['a space inside', 'al ice'],
    ['an emoji', 'alice🙂'],
    ['a non-ASCII letter', 'alicé'],
    ['an empty string', ''],
  ])('rejects %s', (_case, raw) => {
    expect(parseLabel(raw)).toBeNull();
  });
});

describe('agent names', () => {
  it('derives an 8-hex-digit code from the wallet id', () => {
    expect(agentCode(WALLET_ID)).toBe('3f2a9c1e');
  });

  it('nests the agent under mcp.<label>.<parent>', () => {
    expect(agentName(WALLET_ID, 'alice', 'carnival.eth')).toBe('3f2a9c1e.mcp.alice.carnival.eth');
    expect(labelName('alice', 'carnival.eth')).toBe('alice.carnival.eth');
  });
});

describe('agentContext', () => {
  it('describes the agent, its vault, its chain and how to install it', () => {
    const name = '3f2a9c1e.mcp.alice.carnival.eth';
    const text = agentContext({
      name,
      wallet: AGENT,
      vault: VAULT,
      extensions: 'news,trading',
      amberSizePct: 25,
    });

    expect(text).toContain(VAULT);
    expect(text).toContain('chain 296');
    expect(text).toContain('25%');
    expect(text).toContain(`AGENT_NAME=${name}`);
    expect(text).toContain('npx -y hedera-guardrail-mcp');
  });

  it('says soft guardrails are off when no extension runs', () => {
    const text = agentContext({
      name: 'x.mcp.alice.carnival.eth',
      wallet: AGENT,
      vault: VAULT,
      extensions: 'none',
      amberSizePct: 25,
    });

    expect(text).toContain('Soft guardrails are off.');
  });
});

const dns = (name: string) => toHex(packetToBytes(name));

describe('encodeRecordCalls', () => {
  it('encodes the label claim, the agent address and every text record, in that order', () => {
    const calls = encodeRecordCalls({
      agent: { name: 'abc.mcp.alice.carnival.eth', address: AGENT },
      texts: { 'guardrail.extensions': 'news', 'guardrail.vault': VAULT },
      label: { name: 'alice.carnival.eth', owner: OWNER },
    });

    const decoded = calls.map((data) => decodeFunctionData({ abi: resolverAbi, data }));
    expect(decoded.map((call) => call.functionName)).toEqual([
      'setAddress',
      'setAddress',
      'setText',
      'setText',
    ]);
    expect(decoded[0]?.args).toEqual([dns('alice.carnival.eth'), 60n, OWNER.toLowerCase()]);
    expect(decoded[1]?.args).toEqual([dns('abc.mcp.alice.carnival.eth'), 60n, AGENT.toLowerCase()]);
    expect(decoded[2]?.args).toEqual([
      dns('abc.mcp.alice.carnival.eth'),
      'guardrail.extensions',
      'news',
    ]);
  });

  it('leaves the label alone when no claim is asked for', () => {
    const calls = encodeRecordCalls({
      agent: { name: 'abc.mcp.alice.carnival.eth', address: AGENT },
      texts: {},
    });

    expect(calls).toHaveLength(1);
    const decoded = decodeFunctionData({ abi: resolverAbi, data: calls[0] ?? '0x' });
    expect(decoded.args).toEqual([dns('abc.mcp.alice.carnival.eth'), 60n, AGENT.toLowerCase()]);
  });
});
