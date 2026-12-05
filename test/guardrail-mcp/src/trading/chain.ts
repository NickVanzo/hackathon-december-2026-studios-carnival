import { createPublicClient, defineChain, http } from 'viem';

import { config } from '../config.ts';

export const hederaTestnet = defineChain({
  id: config.chainId,
  name: 'Hedera Testnet',
  nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 }, // JSON-RPC uses weibars (18 dp); contracts see tinybars (8 dp)
  rpcUrls: { default: { http: [config.rpcUrl] } },
});

export const client = createPublicClient({ chain: hederaTestnet, transport: http(config.rpcUrl) });

/** 1 tinybar = 10^10 weibar. */
export const WEIBAR_PER_TINYBAR = 10_000_000_000n;
