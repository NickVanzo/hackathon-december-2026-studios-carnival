import { AccountId, Client, PrivateKey, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';

import type { HederaConfig, HederaNetwork } from '#src/config.ts';

export type PublishResult = { topicId: string; sequence: number };

export interface DecisionPublisher {
  publish(message: string): Promise<PublishResult>;
  close(): Promise<void>;
}

const DER_PREFIX = '302';

/**
 * Parses the operator private key. DER keys start with `302`; anything else is read as ECDSA hex.
 *
 * @param raw - The `HEDERA_OPERATOR_KEY` value.
 * @returns The parsed key.
 * @throws {Error} A generic message that never includes the key text.
 */
export function parseOperatorKey(raw: string): PrivateKey {
  try {
    return raw.startsWith(DER_PREFIX)
      ? PrivateKey.fromStringDer(raw)
      : PrivateKey.fromStringECDSA(raw);
  } catch {
    throw new Error('HEDERA_OPERATOR_KEY is not a valid DER or ECDSA private key');
  }
}

/**
 * Creates a Hedera client for a network, signed in as the operator account.
 *
 * @param operatorId - The operator account id, such as `0.0.12345`.
 * @param operatorKey - The operator's private key.
 * @param network - The network to connect to.
 * @returns A client the caller must close.
 */
export function createOperatorClient(
  operatorId: string,
  operatorKey: PrivateKey,
  network: HederaNetwork,
): Client {
  const client = network === 'mainnet' ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(AccountId.fromString(operatorId), operatorKey);
  return client;
}

/**
 * Creates a publisher that submits messages to one HCS topic as the operator account.
 *
 * @param config - Validated Hedera settings.
 * @returns A publisher. Its client is closed by `close()`.
 * @throws {Error} When the operator key cannot be parsed.
 */
export function createHederaPublisher(config: HederaConfig): DecisionPublisher {
  const client = createOperatorClient(
    config.operatorId,
    parseOperatorKey(config.operatorKey),
    config.network,
  );
  return {
    async publish(message) {
      const response = await new TopicMessageSubmitTransaction({
        topicId: config.topicId,
        message,
      }).execute(client);
      const receipt = await response.getReceipt(client);
      const sequence = receipt.topicSequenceNumber;
      if (sequence === null) {
        throw new Error(`receipt for topic ${config.topicId} has no sequence number`);
      }
      return { topicId: config.topicId, sequence: sequence.toNumber() };
    },
    async close() {
      client.close();
    },
  };
}
