# MPC signer: integration notes for the guardrail MCP

For the author of `docs/guardrail-mcp-spec.md`. This replaces §7's `POST /sign` contract. `POST /log` is covered in §5.

The signer (`mpc-server/`) is a real 2-of-3 threshold wallet (DKLs23). The private key never exists
in one place. The server holds shard 0, the agent holds shard 1, and the user's shard 2 is stored
encrypted to the user. A signature needs the server and the agent to compute it **together**, so the
agent's shard must stay with the MCP. It is never sent to the server. That is the reason for the
four changes below.

## 1. Sign with a function call, not `POST /sign { agentShard, tx }`

Sending the shard to the server would put two shards on one machine, which defeats the design. The
signer package exports a client that runs the agent's half of the protocol (3 HTTP round trips,
about 1 s in total):

```ts
import { signTransaction, SigningError, DigestMismatchError } from 'mpc-server';

const { signature, serializedSignedTransaction } = await signTransaction({
  baseUrl: process.env.SIGNER_URL!,   // e.g. https://signer.example:3000
  credentials,                        // see §4
  transaction,                        // see §2
});
```

- The client hashes the transaction locally and aborts with `DigestMismatchError` if the server
  claims a different digest.
- On a non-2xx response it throws `SigningError` with `status` and `code`:
  - `401 unauthorized`: bad API key
  - `403 policy_denied`: blocked by a server-side rule (no server-side rules exist yet; your soft
    guardrails stay in the MCP)
  - `404`: unknown wallet, or the session expired after 60 s
  - `422 signature_mismatch`: wrong shard for this wallet
  - `429 too_many_sessions`: more than 5 signings in flight for one wallet
- The package is TypeScript source (`exports: ./src/index.ts`). It depends on
  `@silencelaboratories/dkls-wasm-ll-node` (WASM). That library is under a **non-commercial**
  licence, so its notice must ship with the MCP.
- How to depend on it from `packages/mcp`: `"mpc-server": "file:../../mpc-server"`. If you publish
  the MCP to npm for `npx`, bundle it (tsup/esbuild) and copy the `.wasm` file next to the bundle.

## 2. Send a complete transaction, not `{ to, data, value }`

The server signs only what it hashes itself, so it needs every signed field. It accepts EIP-1559
(or legacy) JSON with amounts as decimal strings:

```json
{
  "type": "eip1559", "chainId": 296, "nonce": 7,
  "to": "0x…vault", "value": "0", "data": "0x…",
  "gas": "300000", "maxFeePerGas": "…", "maxPriorityFeePerGas": "…"
}
```

viem fills these in from Hashio:

```ts
import { createPublicClient, http } from 'viem';
import { hederaTestnet } from 'viem/chains';

const client = createPublicClient({ chain: hederaTestnet, transport: http(process.env.HEDERA_RPC) });
const req = await client.prepareTransactionRequest({
  account: credentials.address, to: vault, data, value: 0n, type: 'eip1559',
});
const transaction = {
  type: 'eip1559', chainId: 296, nonce: req.nonce, to: vault, data, value: '0',
  gas: req.gas.toString(),
  maxFeePerGas: req.maxFeePerGas.toString(),
  maxPriorityFeePerGas: req.maxPriorityFeePerGas.toString(),
} as const;
```

Unknown fields are rejected, and `chainId` is required.

## 3. Broadcast it yourself: the server returns a signed transaction, not a `txHash`

```ts
const txHash = await client.sendRawTransaction({ serializedTransaction: serializedSignedTransaction });
```

The server never sends transactions, so it needs no RPC access. Dry-run mode stays as it is: if
`SIGNER_URL` is unset, return `transaction` without signing.

## 4. Use a credentials file, not an `AGENT_SHARD` environment variable

The agent's shard is about 250 KB (about 330 KB as base64). That is far too big to paste into a
`claude mcp add -e` command. When the user creates a wallet, the website receives one JSON bundle and
offers it as a download:

```json
{ "walletId": "…uuid…", "address": "0x…", "apiKey": "mpck_…", "keyshare": "<base64>" }
```

Suggested environment: `AGENT_CREDENTIALS=/path/to/agent-credentials.json` (file mode 600),
replacing `AGENT_SHARD`. Load it with `JSON.parse(await readFile(path, 'utf8'))` and pass it
unchanged as `credentials`. `credentials.address` is the agent's EVM address. Use it as the `agent`
argument to `VaultFactory.create` and as the address that receives the ~5 HBAR gas top-up.

Updated install command:

```
claude mcp add guardrail \
  -e AGENT_CREDENTIALS=$HOME/.guardrail/agent-credentials.json \
  -e VAULT=0x... -e SIGNER_URL=https://... \
  -- npx -y @studios-carnival/guardrail-mcp
```

## 5. Log decisions with `submitDecision`, not `POST /log`

The signer package exports `submitDecision`, which publishes a risk decision to the wallet's decision
log. It uses the same credentials and transport as `signTransaction`, so the agent does not build the
HTTP request itself.

```ts
import { readFile } from 'node:fs/promises';
import { SigningError, submitDecision } from 'mpc-server';

const credentials = JSON.parse(await readFile(process.env.AGENT_CREDENTIALS!, 'utf8'));

try {
  const { topicId, sequence } = await submitDecision({
    baseUrl: process.env.SIGNER_URL!,
    credentials,
    decision: {
      ts: new Date().toISOString(),
      level: 'AMBER',
      reasons: ['slippage above 1%'],
      action: 'blocked',
      side: 'USDC->HBAR',
      amountIn: '50',
      txHash: null,
      demo: false,
    },
  });
} catch (error) {
  if (error instanceof SigningError) {
    // error.status is the HTTP status (0 when no response was received); error.code is the code.
  }
  throw error;
}
```

The decision fields are:

- `ts`: ISO 8601 datetime.
- `level`: `GREEN`, `AMBER` or `RED`.
- `reasons`: up to 10 strings, each 1 to 200 characters.
- `action`: `swap` or `blocked`.
- `side`: `HBAR->USDC` or `USDC->HBAR`.
- `amountIn`: decimal string, up to 40 characters.
- `txHash`: `0x` plus 64 hex characters, or `null`.
- `demo`: boolean.

Unknown fields are rejected. The server adds the wallet id, the wallet address and the receive time.

The response on success is `{ "topicId": "0.0.67890", "sequence": 12 }`. `topicId` is the decision
log topic, and `sequence` is the message's sequence number on it.

`submitDecision` throws `SigningError` with `status` and `code` for these responses:

- `400 invalid_request`: the decision does not match the schema.
- `400 decision_too_large`: the message exceeds 1024 bytes. Nothing is published.
- `401 unauthorized`: bad API key.
- `404 not_found`: unknown wallet.
- `429 rate_limited`: more than 30 decisions for this wallet in 60 seconds.
- `502 log_failed`: publishing to Hedera failed or its receipt did not arrive. The message was most
  likely not published, but a receipt timeout can hide a message that was.
- `503 log_unavailable`: the server has no Hedera configuration. Nothing is published.

A `status` of 0 means no response was read, so the message may or may not have been published. The
client does not retry.

`POST /wallets/:id/log` is the HTTP route behind this function. Its `{ "decision": ... }` body is the
same as the body the spec would have sent to `POST /log`. The path is per wallet, and the call is
authenticated with the same API key as signing.

## Mocking until the signer is deployed

Run it locally: `cd mpc-server && pnpm install && MPC_MASTER_KEY=$(openssl rand -hex 32)
DASHBOARD_ORIGIN=http://localhost:5173 pnpm start`. To get credentials, create a wallet through
`POST /auth/challenge` and then `POST /wallets` (see `mpc-server/README.md`).
