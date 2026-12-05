import { TopicCreateTransaction } from '@hiero-ledger/sdk';

import { parseHederaNetwork } from '#src/config.ts';
import { getErrorMessage } from '#src/errors.ts';
import { createOperatorClient, parseOperatorKey } from '#src/logging/publisher.ts';

async function main(): Promise<void> {
  const operatorId = requireEnv('HEDERA_OPERATOR_ID');
  const operatorKey = parseOperatorKey(requireEnv('HEDERA_OPERATOR_KEY'));
  const network = parseHederaNetwork(process.env['HEDERA_NETWORK']);
  const client = createOperatorClient(operatorId, operatorKey, network);
  try {
    const response = await new TopicCreateTransaction()
      .setSubmitKey(operatorKey.publicKey)
      .setTopicMemo('mpc-wallet guardrail decisions')
      .execute(client);
    const { topicId } = await response.getReceipt(client);
    if (topicId === null) {
      throw new Error('topic creation receipt has no topic id');
    }
    const id = topicId.toString();
    process.stdout.write(`${id}\nhttps://hashscan.io/${network}/topic/${id}\n`);
  } finally {
    client.close();
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} must be set`);
  }
  return value;
}

main().catch((error: unknown) => {
  process.stderr.write(`${getErrorMessage(error)}\n`);
  process.exitCode = 1;
});
