import { type AppKit, type ChainAdapter, createAppKit } from "@reown/appkit";
import { EthersAdapter } from "@reown/appkit-adapter-ethers";
import { hederaTestnet } from "@reown/appkit/networks";

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NEXT_PUBLIC_REOWN_PROJECT_ID?: string;
    }
  }
}

/** Public by design: it ships in the client bundle, and Reown limits it to allowlisted origins. */
const DEFAULT_PROJECT_ID = "a6fff88e336b882f47f5dbed86b24aa8";

let appKit: AppKit | undefined;

/**
 * The Reown AppKit instance, created on first use. Browser only: call it from effects and event
 * handlers, never while rendering on the server.
 *
 * Email and social logins and the Coinbase and Base smart wallets are off because they sign with a
 * smart account. Wallet creation needs a plain 65-byte ECDSA signature from the owner key (see
 * `lib/user-key.ts`).
 */
export function getAppKit(): AppKit {
  appKit ??= createAppKit({
    // The cast is for `exactOptionalPropertyTypes`: the adapter declares `namespace` as optional.
    adapters: [new EthersAdapter() as ChainAdapter],
    networks: [hederaTestnet],
    defaultNetwork: hederaTestnet,
    projectId: process.env.NEXT_PUBLIC_REOWN_PROJECT_ID ?? DEFAULT_PROJECT_ID,
    metadata: {
      name: "Carnival Security",
      description: "Guardrails for AI agents that trade on Hedera",
      url: window.location.origin,
      icons: [`${window.location.origin}/icon.svg`],
    },
    enableCoinbase: false,
    enableBaseAccount: false,
    features: {
      email: false,
      socials: false,
      swaps: false,
      onramp: false,
      send: false,
      receive: false,
      history: false,
      analytics: false,
    },
  });
  return appKit;
}
