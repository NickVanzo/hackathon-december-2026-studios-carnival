import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  createPublicClient,
  createWalletClient,
  http,
  isAddressEqual,
  parseAbi,
} from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

import type { EnsConfig } from '#src/config.ts';
import {
  agentContext,
  agentName,
  encodeRecordCalls,
  ENS_TEXT_KEYS,
  labelName,
  MPC_SCHEME,
  thresholdsRecord,
  resolverAbi,
  type ExtensionsValue,
  type RecordWrite,
  type Thresholds,
} from '#src/ens/names.ts';

/** ENS on Sepolia, as the publisher needs it. Replaced by a fake in tests. */
export interface EnsChain {
  /** The name's ETH address record, or null when it has none. */
  resolveAddress(name: string): Promise<Address | null>;
  /** Simulates, then sends one `multicall` to the parent's resolver. Returns the transaction hash. */
  sendMulticall(parent: string, calls: Hex[]): Promise<Hex>;
  /** Waits until the transaction is mined. */
  waitForReceipt(hash: Hex): Promise<'success' | 'reverted'>;
}

/** Reads a GuardedVault on Hedera. Replaced by a fake in tests. */
export interface VaultReader {
  /** The vault's agent and owner, or null when the address is not a vault (no code, or a revert). */
  roles(vault: Address): Promise<{ agent: Address; owner: Address } | null>;
}

/** Stops a publish with an HTTP status and a snake_case error code. */
export class EnsPublishError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, options?: ErrorOptions) {
    super(code, options);
    this.name = 'EnsPublishError';
    this.status = status;
    this.code = code;
  }
}

export type PublishAgentInput = {
  walletId: string;
  wallet: Address;
  owner: Address;
  /** Already normalised and validated with `parseLabel`. */
  label: string;
  extensions: ExtensionsValue;
  amberSizePct: number;
  vault: Address;
  /** Soft-guardrail thresholds that differ from the MCP's defaults. Empty means all defaults. */
  thresholds: Thresholds;
  /** True while the owner wants the agent stopped. */
  paused: boolean;
  /** The wallet's compressed group public key. */
  publicKey: Hex;
  /** Share fingerprints the signer knows. Older wallets have only the server's. */
  fingerprints: { server: string; agent?: string; owner?: string };
};

export type PublishAgentResult = { name: string; txHash: Hex };

export interface EnsPublisher {
  /**
   * Checks the vault and the label, then writes the agent's records in one transaction.
   *
   * @throws {EnsPublishError} 422 `not_a_vault`, `vault_agent_mismatch` or `vault_owner_mismatch`;
   *   409 `label_taken` or `name_taken`; 502 `vault_unreadable` or `ens_write_failed`.
   */
  publishAgent(input: PublishAgentInput): Promise<PublishAgentResult>;
}

export type EnsPublisherSettings = Pick<EnsConfig, 'parent' | 'signerUrl'>;

/**
 * Runs tasks one at a time, in call order. A failed task does not stop the ones after it.
 *
 * The ENS writer is an EIP-7702 delegated account, and nodes accept only one pending transaction
 * from it, so each write waits for the previous one's receipt.
 */
export class SerialQueue {
  #tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(task);
    this.#tail = result.catch(() => undefined);
    return result;
  }
}

/**
 * Creates the publisher from chain ports. The label check and the write share one queue slot, so
 * two owners cannot both claim an unset label through this signer.
 *
 * @param settings - The parent name and this signer's public URL.
 * @param ens - ENS access on Sepolia.
 * @param vaults - Vault reads on Hedera.
 */
export function createEnsPublisher(
  settings: EnsPublisherSettings,
  ens: EnsChain,
  vaults: VaultReader,
): EnsPublisher {
  const queue = new SerialQueue();
  return {
    async publishAgent(input) {
      await checkVault(vaults, input);
      const name = agentName(input.walletId, input.label, settings.parent);
      const owned = labelName(input.label, settings.parent);
      const texts = {
        [ENS_TEXT_KEYS.extensions]: input.extensions,
        [ENS_TEXT_KEYS.amberSizePct]: String(input.amberSizePct),
        [ENS_TEXT_KEYS.vault]: input.vault,
        [ENS_TEXT_KEYS.signer]: settings.signerUrl,
        [ENS_TEXT_KEYS.thresholds]: thresholdsRecord(input.thresholds),
        [ENS_TEXT_KEYS.paused]: input.paused ? 'true' : 'false',
        [ENS_TEXT_KEYS.mpcPubkey]: input.publicKey,
        [ENS_TEXT_KEYS.mpcScheme]: MPC_SCHEME,
        [ENS_TEXT_KEYS.shareServer]: input.fingerprints.server,
        ...(input.fingerprints.agent === undefined
          ? {}
          : { [ENS_TEXT_KEYS.shareAgent]: input.fingerprints.agent }),
        ...(input.fingerprints.owner === undefined
          ? {}
          : { [ENS_TEXT_KEYS.shareOwner]: input.fingerprints.owner }),
        [ENS_TEXT_KEYS.agentContext]: agentContext({
          name,
          wallet: input.wallet,
          vault: input.vault,
          extensions: input.extensions,
          amberSizePct: input.amberSizePct,
        }),
      };
      return queue.run(async () => {
        const write: RecordWrite = { agent: { name, address: input.wallet }, texts };
        const [labelOwner, nameOwner] = await ensRead(() =>
          Promise.all([ens.resolveAddress(owned), ens.resolveAddress(name)]),
        );
        if (labelOwner === null) {
          write.label = { name: owned, owner: input.owner };
        } else if (!isAddressEqual(labelOwner, input.owner)) {
          throw new EnsPublishError(409, 'label_taken');
        }
        if (nameOwner !== null && !isAddressEqual(nameOwner, input.wallet)) {
          throw new EnsPublishError(409, 'name_taken');
        }
        const txHash = await sendAndWait(ens, settings.parent, encodeRecordCalls(write));
        return { name, txHash };
      });
    },
  };
}

async function checkVault(vaults: VaultReader, input: PublishAgentInput): Promise<void> {
  let roles: Awaited<ReturnType<VaultReader['roles']>>;
  try {
    roles = await vaults.roles(input.vault);
  } catch (error) {
    throw new EnsPublishError(502, 'vault_unreadable', { cause: error });
  }
  if (roles === null) {
    throw new EnsPublishError(422, 'not_a_vault');
  }
  if (!isAddressEqual(roles.agent, input.wallet)) {
    throw new EnsPublishError(422, 'vault_agent_mismatch');
  }
  if (!isAddressEqual(roles.owner, input.owner)) {
    throw new EnsPublishError(422, 'vault_owner_mismatch');
  }
}

async function ensRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new EnsPublishError(502, 'ens_write_failed', { cause: error });
  }
}

async function sendAndWait(ens: EnsChain, parent: string, calls: Hex[]): Promise<Hex> {
  let txHash: Hex;
  let status: 'success' | 'reverted';
  try {
    txHash = await ens.sendMulticall(parent, calls);
    status = await ens.waitForReceipt(txHash);
  } catch (error) {
    throw new EnsPublishError(502, 'ens_write_failed', { cause: error });
  }
  if (status !== 'success') {
    throw new EnsPublishError(502, 'ens_write_failed');
  }
  return txHash;
}

const RECEIPT_TIMEOUT_MS = 120_000;
const vaultAbi = parseAbi([
  'function agent() view returns (address)',
  'function owner() view returns (address)',
]);

/**
 * ENS on Sepolia through viem, writing as the `ENS_WRITER_KEY` account.
 *
 * @param config - Validated ENS settings. The key is turned into an account here and kept only
 *   inside viem's account object; it is never logged.
 */
export function createViemEnsChain(config: EnsConfig): EnsChain {
  const account = privateKeyToAccount(config.writerKey);
  const client = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(config.rpcUrl) });
  return {
    resolveAddress: (name) => client.getEnsAddress({ name }),
    async sendMulticall(parent, calls) {
      const resolver = await client.getEnsResolver({ name: parent });
      // Reverts here, before any gas is spent, if the writer has lost its roles.
      const { request } = await client.simulateContract({
        account,
        address: resolver,
        abi: resolverAbi,
        functionName: 'multicall',
        args: [calls],
      });
      return wallet.writeContract(request);
    },
    async waitForReceipt(hash) {
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
      return receipt.status;
    },
  };
}

/**
 * GuardedVault reads on Hedera through its JSON-RPC relay.
 *
 * @param rpcUrl - A Hedera JSON-RPC URL, such as https://testnet.hashio.io/api.
 */
export function createHederaVaultReader(rpcUrl: string): VaultReader {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    async roles(vault) {
      try {
        const [agent, owner] = await Promise.all([
          client.readContract({ address: vault, abi: vaultAbi, functionName: 'agent' }),
          client.readContract({ address: vault, abi: vaultAbi, functionName: 'owner' }),
        ]);
        return { agent, owner };
      } catch (error) {
        if (
          error instanceof BaseError &&
          error.walk(
            (cause) =>
              cause instanceof ContractFunctionZeroDataError ||
              cause instanceof ContractFunctionRevertedError,
          ) !== null
        ) {
          return null;
        }
        throw error;
      }
    },
  };
}
