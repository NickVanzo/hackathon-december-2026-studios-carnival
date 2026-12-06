# mpc-server

A 2-of-3 threshold wallet server for EVM transactions, using DKLs23 threshold ECDSA over secp256k1.
The wallet's private key is never assembled in one place. It exists as three shares, and any two of
them can sign together.

## Overview

| Party id | Holder | Storage                                                                        |
| -------- | ------ | ------------------------------------------------------------------------------ |
| 0        | Server | `server-share.enc` in the wallet directory, AES-256-GCM under `MPC_MASTER_KEY` |
| 1        | Agent  | Returned once by the creation call, held by the agent (for example the MCP)    |
| 2        | User   | `user-share.enc`, encrypted to the user's X25519 public key                    |

A signature needs party 1 and party 0 to run the protocol together. The agent's client module
(`signTransaction`) runs party 1. The server runs party 0 and signs only a transaction it parses and
hashes itself, after its policy check.

### Trust model

The server is trusted only during the creation ceremony. In that ceremony it runs the key generation
for all three parties in one process, so it sees shares 1 and 2 briefly. It returns share 1 to the
caller once and does not keep it. It stores share 2 encrypted to the user, so it cannot read it
afterwards. After creation, signing needs the agent and the server together, and the server holds
only one share.

## Setup

Requires Node 22 or later and pnpm (pinned in `package.json`).

```sh
pnpm install
MPC_MASTER_KEY=$(openssl rand -hex 32) DASHBOARD_ORIGIN=http://localhost:5173 pnpm start
```

Environment variables, read once at startup. The server exits when a required variable is missing or
malformed.

| Variable              | Required               | Default                                       | Meaning                                                                                                                                                                                   |
| --------------------- | ---------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MPC_MASTER_KEY`      | yes                    | none                                          | 32 bytes as 64 hex characters. Encrypts the server share. Keep it secret and keep it stable: changing it makes existing wallets unusable.                                                 |
| `PORT`                | no                     | `3000`                                        | TCP port to listen on, on all interfaces.                                                                                                                                                 |
| `DATA_DIR`            | no                     | `data` under the working directory            | Directory holding one subdirectory per wallet. Resolved to an absolute path.                                                                                                              |
| `DASHBOARD_ORIGIN`    | yes                    | none                                          | Origin allowed by CORS for the browser-called endpoints, e.g. `http://localhost:5173`.                                                                                                    |
| `HEDERA_OPERATOR_ID`  | no, with the other two | none                                          | Hedera account that publishes decisions, e.g. `0.0.12345`.                                                                                                                                |
| `HEDERA_OPERATOR_KEY` | no, with the other two | none                                          | Operator private key: DER hex starting `302`, or `0x`-prefixed 32-byte ECDSA hex. Never logged or returned.                                                                               |
| `HEDERA_TOPIC_ID`     | no, with the other two | none                                          | Consensus topic that receives decisions, e.g. `0.0.67890`. See [Decision log](#decision-log).                                                                                             |
| `HEDERA_NETWORK`      | no                     | `testnet`                                     | `testnet` or `mainnet`.                                                                                                                                                                   |
| `ENS_WRITER_KEY`      | no                     | none                                          | Sepolia private key (64 hex characters, `0x` optional) of the account with write roles on the ENS parent's resolver. Turns ENS on. Never logged or returned. See [ENS names](#ens-names). |
| `SIGNER_PUBLIC_URL`   | with `ENS_WRITER_KEY`  | none                                          | This server's public `https` URL, written to each agent's `guardrail.signer` record, e.g. `https://mpc.example.com`.                                                                      |
| `ENS_RPC`             | no                     | `https://ethereum-sepolia-rpc.publicnode.com` | Sepolia JSON-RPC URL for ENS reads and writes.                                                                                                                                            |
| `ENS_PARENT`          | no                     | `carnival.eth`                                | ENS name the agents' names are created under.                                                                                                                                             |
| `HEDERA_RPC`          | no                     | `https://testnet.hashio.io/api`               | Hedera JSON-RPC URL used to read a vault's `agent()` and `owner()` before ENS records are written.                                                                                        |

`HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` and `HEDERA_TOPIC_ID` are all set or all unset. If
only some are set, the server exits at startup and names the missing ones. If none are set, the server runs and `POST /wallets/:id/log`
returns `503 log_unavailable`.

If `ENS_WRITER_KEY` is not set, the server runs and `PUT /wallets/:id/ens` returns
`503 ens_not_configured`. If it is set, `SIGNER_PUBLIC_URL` is required.

Other scripts:

- `pnpm test`: run the test suite.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: static checks.

## HTTP API

All bodies are JSON. Errors have the form `{ "error": "<code>" }`. The server never returns library
error text, key material or session bytes. Requests larger than 512 KiB get `413 payload_too_large`.

### 0. `GET /health`

Liveness probe. Unauthenticated. Response `200`: `{ "status": "ok" }`. It reports nothing about
wallets or configuration.

### 1. `POST /auth/challenge`

Issues a single-use challenge for the owner to sign. A challenge expires after 5 minutes.

Request:

```json
{ "ownerAddress": "0x...", "purpose": "create-wallet" }
```

`purpose` is optional: `create-wallet` (the default, for `POST /wallets`) or `update-ens` (for
`PUT /wallets/:id/ens`). A challenge is accepted only by the route of its purpose.

Response `200`:

```json
{ "challenge": "MPC Wallet: create wallet\nOwner: 0x...\nNonce: <32 hex>\nExpires: <ISO 8601>" }
```

For `update-ens` the first line is `MPC Wallet: update ENS records`.

Errors: `400 invalid_request`.

### 2. `POST /wallets`

Creates a wallet. The owner must sign the challenge with EIP-191 `personal_sign`.

Request:

```json
{
  "ownerAddress": "0x...",
  "challenge": "<the challenge text from step 1>",
  "signature": "0x...",
  "userEncryptionPublicKey": "<64 hex characters, optional 0x prefix>"
}
```

Response `201`:

```json
{
  "walletId": "<uuid>",
  "address": "0x...",
  "agentCredentials": {
    "walletId": "<uuid>",
    "address": "0x...",
    "apiKey": "mpck_...",
    "keyshare": "<base64, about 330 KB>"
  }
}
```

`agentCredentials` is returned once. The server keeps only the SHA-256 hash of the API key, and no
copy of the agent share.

Errors: `400 invalid_request`, `401 invalid_challenge` (unknown, expired, reused or wrongly signed
challenge).

### 3. `GET /wallets?owner=<address>`

Lists the wallets created by an owner, oldest first. This route is unauthenticated: anyone who
knows an owner address can see that owner's wallet addresses. Wallet addresses are public and no
secret is returned.

Request: query parameter `owner`, any valid EVM address in any letter case.

Response `200`:

```json
{
  "wallets": [
    {
      "walletId": "<uuid>",
      "address": "0x...",
      "createdAt": "<ISO 8601>",
      "ensName": "<code>.mcp.<label>.carnival.eth"
    }
  ]
}
```

`ensName` is present only after the agent's ENS records have been published with
`PUT /wallets/:id/ens`. The list is empty when the owner has no wallets. The response never includes API key hashes,
public keys, owner addresses or key shares.

Errors: `400 invalid_request` (`owner` is missing, repeated or not a valid address, or the query has
any other parameter).

### 4. `POST /wallets/:id/sign-sessions`

Starts a signing session. This is round 1 of the protocol. The server parses the transaction, computes
the digest, and checks its policies before it creates its half of the session.

Headers: `authorization: Bearer <apiKey>`, `content-type: application/json`.

Request:

```json
{
  "transaction": {
    "type": "eip1559",
    "chainId": 296,
    "nonce": 7,
    "to": "0x...",
    "value": "0",
    "data": "0x...",
    "gas": "300000",
    "maxFeePerGas": "1000000000",
    "maxPriorityFeePerGas": "1"
  },
  "agentMsg1": { "from": 1, "to": 0, "payload": "<base64>" }
}
```

`transaction` is an EIP-1559 (`type: "eip1559"`) or legacy (`type: "legacy"`, with `gasPrice`)
transaction. Amounts are decimal strings. `chainId` is required. Unknown fields are rejected.
`to` and `data` are optional.

Response `200`:

```json
{
  "sessionId": "<id>",
  "digest": "0x<keccak256 of the unsigned transaction>",
  "serverMsg1": { "from": 0, "to": null, "payload": "<base64>" },
  "serverMsg2": { "from": 0, "to": 1, "payload": "<base64>" }
}
```

Errors: `400 invalid_request` (malformed transaction or body), `400 protocol_error` (the agent
message is not valid for this round), `401 unauthorized`, `403 policy_denied` (body also has `rule`
and `reason`; no policy rules exist yet, so this is not returned today), `404 not_found` (unknown
wallet), `429 too_many_sessions` (more than 5 open sessions for the wallet).

### 5. `POST /wallets/:id/sign-sessions/:sessionId/presign`

Round 2. The session must be at round 1. Once this call takes the session, it is gone unless the call
succeeds.

Request:

```json
{
  "agentMsg2": { "from": 1, "to": 0, "payload": "<base64>" },
  "agentMsg3": { "from": 1, "to": 0, "payload": "<base64>" }
}
```

Response `200`:

```json
{
  "serverMsg3": { "from": 0, "to": 1, "payload": "<base64>" },
  "serverMsg4": { "from": 0, "to": null, "payload": "<base64>" }
}
```

Errors: `400 invalid_request`, `400 protocol_error`, `401 unauthorized`, `404 not_found`,
`404 session_not_found` (unknown, expired after 60 seconds, already used, or at another round).

### 6. `POST /wallets/:id/sign-sessions/:sessionId/finalize`

Round 3. The server combines the signature and checks that it recovers to the wallet address.

Request:

```json
{ "agentMsg4": { "from": 1, "to": null, "payload": "<base64>" } }
```

Response `200`:

```json
{
  "signature": { "r": "0x<32 bytes>", "s": "0x<32 bytes>", "yParity": 0 },
  "serializedSignedTransaction": "0x<signed transaction, ready to broadcast>"
}
```

The session is deleted when this call completes, successfully or not. The server does not broadcast
transactions.

Errors: `400 invalid_request`, `400 protocol_error`, `401 unauthorized`, `404 not_found`,
`404 session_not_found`, `422 signature_mismatch` (the agent share does not belong to this wallet).

### 7. `POST /wallets/:id/log`

Publishes one risk decision from the agent to the wallet's decision log. See
[Decision log](#decision-log) for the message format and limits.

Headers: `authorization: Bearer <apiKey>`, `content-type: application/json`.

Request:

```json
{
  "decision": {
    "ts": "2026-12-05T12:00:00.000Z",
    "level": "GREEN",
    "reasons": ["volatility within limits"],
    "action": "swap",
    "side": "HBAR->USDC",
    "amountIn": "200",
    "txHash": null,
    "demo": false
  }
}
```

Response `200`:

```json
{ "topicId": "0.0.67890", "sequence": 12 }
```

`sequence` is the message's sequence number on the topic.

Errors:

- `400 invalid_request`: the body does not match the decision schema.
- `400 decision_too_large`: the log envelope exceeds 1024 bytes. Nothing is published.
- `401 unauthorized`: missing or wrong API key.
- `404 not_found`: unknown wallet.
- `429 rate_limited`: the wallet has made 30 calls in the last 60 seconds.
- `502 log_failed`: publishing failed or the receipt did not arrive (a receipt timeout can hide a published message).
- `503 log_unavailable`: the server has no Hedera configuration.

### 8. `PUT /wallets/:id/ens`

Publishes or updates the agent's ENS records, so the guardrail MCP can be installed with only
`AGENT_NAME` and `AGENT_SHARES`. See [ENS names](#ens-names). The owner must sign a challenge
issued with `"purpose": "update-ens"`, with EIP-191 `personal_sign`.

Request:

```json
{
  "ownerAddress": "0x...",
  "challenge": "<the update-ens challenge text>",
  "signature": "0x...",
  "label": "alice",
  "extensions": "news,trading",
  "amberSizePct": 25,
  "vault": "0x..."
}
```

| Field          | Rule                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------- |
| `label`        | One label, 3 to 32 characters after ENS normalisation: `a-z`, `0-9` and inner hyphens        |
| `extensions`   | `news`, `trading`, `news,trading` or `none`                                                  |
| `amberSizePct` | Number from 0 to 100                                                                         |
| `vault`        | The GuardedVault on Hedera testnet whose `agent()` is this wallet and `owner()` is the owner |

Response `200`:

```json
{ "name": "<code>.mcp.alice.carnival.eth", "txHash": "0x<Sepolia transaction hash>" }
```

The call returns after the transaction is mined, which takes 10 to 30 seconds. The name is stored
on the wallet and listed by `GET /wallets`.

Errors:

- `400 invalid_request`: the body does not match the schema.
- `400 invalid_label`: `label` is not a valid label.
- `401 invalid_challenge`: unknown, expired, reused or wrongly signed challenge, or one issued for
  another purpose.
- `403 not_owner`: the signer is not the wallet's owner.
- `404 not_found`: unknown wallet.
- `409 label_taken`: `<label>.carnival.eth` already resolves to another address.
- `409 name_taken`: the agent's name already resolves to another address.
- `422 not_a_vault`: no contract at `vault`.
- `422 vault_agent_mismatch`: the vault's `agent()` is not this wallet.
- `422 vault_owner_mismatch`: the vault's `owner()` is not the signer.
- `502 vault_unreadable`: the Hedera RPC call failed.
- `502 ens_write_failed`: an ENS read, the simulation, the transaction or its receipt failed.
- `503 ens_not_configured`: the server has no `ENS_WRITER_KEY`.

The challenge is consumed by the call even when it fails, so a retry needs a new one.

## ENS names

When `ENS_WRITER_KEY` is set, each agent can have an ENS name on Sepolia whose records hold its
MCP configuration:

```
<code>.mcp.<label>.carnival.eth
```

- `<label>` is chosen by the owner. `<label>.carnival.eth` gets an address record equal to the
  owner's address the first time it is used, and from then on only that owner can publish under
  it.
- `<code>` is the first 8 hex digits of the wallet id.

Subnames need no registration: the parent's resolver serves any name below it, and writing the
first record creates the name. One update is one `multicall` transaction to the resolver of
`ENS_PARENT` (found with `getEnsResolver`), simulated before it is sent. It sets:

| Record                     | Value                                                                          |
| -------------------------- | ------------------------------------------------------------------------------ |
| ETH address of `<label>…`  | The owner's address, only when the label has no address yet                    |
| ETH address of the agent   | The wallet's address                                                           |
| `guardrail.extensions`     | `extensions`                                                                   |
| `guardrail.amber-size-pct` | `amberSizePct`                                                                 |
| `guardrail.vault`          | `vault`                                                                        |
| `guardrail.signer`         | `SIGNER_PUBLIC_URL`                                                            |
| `guardrail.thresholds`     | JSON of the optional `thresholds` (soft-guardrail thresholds), `{}` = defaults |
| `guardrail.paused`         | `true` or `false`, from the request's optional `paused` (default false)        |
| `mpc.pubkey`               | The wallet's 33-byte compressed group public key                               |
| `mpc.scheme`               | How the key is split, and that the signer dealt the shares                     |
| `mpc.share.server`         | `sha256:<hex>` fingerprint of the server's key share                           |
| `mpc.share.agent`          | Fingerprint of the agent's share (wallets created with fingerprints)           |
| `mpc.share.owner`          | Fingerprint of the owner's recovery share (same wallets)                       |
| `agent-context`            | ENSIP-26 plain-text description of the agent and how to install its MCP        |

### ENS authorises every signature

Once a wallet has a published name, `POST /wallets/:id/sign-sessions` reads the name on Sepolia
before the server takes part in a signature. It answers `403` and signs nothing when:

| Error                | Meaning                                                         |
| -------------------- | --------------------------------------------------------------- |
| `ens_name_mismatch`  | The name no longer resolves to this wallet's address            |
| `ens_paused`         | `guardrail.paused` is `true`: the owner's kill switch           |
| `ens_vault_mismatch` | The transaction's `to` is not the vault in `guardrail.vault`    |
| `ens_share_mismatch` | The server's share is not the one `mpc.share.server` commits to |

It answers `503 ens_unreadable` when the records cannot be read: the gate fails closed. Reads are
reused for 10 seconds, so a pause takes effect within seconds. Wallets without a name are not
gated. The fingerprints are the signer's own statement about shares it dealt: they detect a wrong
or swapped share file, they do not prove the key generation was honest.

The writer account is an EIP-7702 delegated account, and nodes accept only one pending transaction
from it. The server therefore runs ENS updates one at a time: each waits for the previous receipt.
The label check runs in the same slot as the write, so two owners cannot both claim a free label
through this server. Each update costs the writer Sepolia ETH.

## Decision log

When the `HEDERA_*` variables are set, each accepted decision is published as one message on a
Hedera Consensus Service topic. The message is a JSON envelope:

```json
{
  "v": 1,
  "walletId": "<uuid>",
  "wallet": "0x...",
  "receivedAt": "<ISO 8601, set by the server>",
  "decision": { "ts": "...", "level": "GREEN", "...": "..." }
}
```

The `decision` object has these fields, and unknown fields are rejected:

| Field      | Type                                       |
| ---------- | ------------------------------------------ |
| `ts`       | ISO 8601 datetime                          |
| `level`    | `GREEN`, `AMBER` or `RED`                  |
| `reasons`  | Up to 10 strings, each 1 to 200 characters |
| `action`   | `swap` or `blocked`                        |
| `side`     | `HBAR->USDC` or `USDC->HBAR`               |
| `amountIn` | Decimal string, up to 40 characters        |
| `txHash`   | `0x` plus 64 hex characters, or `null`     |
| `demo`     | Boolean                                    |

Limits:

- The envelope is at most 1024 bytes of UTF-8, the size of one HCS message. Larger decisions get
  `400 decision_too_large`.
- Each wallet may make 30 calls per 60-second window. The 31st call gets `429 rate_limited`. Other
  wallets are not affected.
- Each published message costs the operator account HBAR.

Setup:

1. Create the topic with the operator account. The topic's submit key is the operator key, so only
   the operator can publish to it:

   ```sh
   HEDERA_OPERATOR_ID=0.0.12345 HEDERA_OPERATOR_KEY=<key> pnpm create-topic
   ```

   The command prints the topic id and its HashScan URL.

2. Set `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY` and `HEDERA_TOPIC_ID`, and optionally
   `HEDERA_NETWORK`, then start the server.
3. Messages appear at `https://hashscan.io/testnet/topic/<id>`, or `https://hashscan.io/mainnet/topic/<id>`
   on mainnet.

### Wire messages

A protocol message is `{ "from": <party id>, "to": <party id> | null, "payload": "<base64>" }`.
`to: null` marks a broadcast. The payload is the DKLs23 message bytes.

## Agent client

The package exports the agent side of the signing protocol. It runs party 1 in the caller's process,
and the agent share never leaves it. The package is TypeScript source, so import it with a
TypeScript-aware loader. The package depends on a WASM library under a non-commercial licence (see
[Licence notice](#licence-notice)).

```ts
import { readFile } from 'node:fs/promises';
import { DigestMismatchError, SigningError, signTransaction } from 'mpc-server';

const credentials = JSON.parse(await readFile(process.env.AGENT_SHARES!, 'utf8'));

try {
  const { signature, serializedSignedTransaction } = await signTransaction({
    baseUrl: 'https://signer.example:3000',
    credentials,
    transaction: {
      type: 'eip1559',
      chainId: 296,
      nonce: 7,
      to: '0x000000000000000000000000000000000000dEaD',
      value: '0',
      gas: '21000',
      maxFeePerGas: '1000000000',
      maxPriorityFeePerGas: '1',
    },
  });
} catch (error) {
  if (error instanceof DigestMismatchError) {
    // The server reported a different digest. Nothing was signed.
  } else if (error instanceof SigningError) {
    // error.status is the HTTP status (0 when no response was received), error.code is the
    // server's error code, or 'network_error', 'protocol_error' or 'unknown'.
  }
  throw error;
}
```

- `baseUrl` must be an `http:` or `https:` origin. Paths are resolved against it.
- `credentials` is the `agentCredentials` object from `POST /wallets`. The client checks its four
  string fields before sending anything.
- The client computes the digest locally. It throws `DigestMismatchError` before the presign call if
  the server reports a different digest.
- After signing, the client checks that the signature recovers to the wallet address over the local
  digest, and that `serializedSignedTransaction` is the requested transaction with that signature.
  Otherwise it throws `SigningError` with code `protocol_error`.
- A redirect from the server is an error (`SigningError` with code `network_error`), not followed.

## User-share encryption

The user's share (party 2) is stored as `user-share.enc` in the wallet directory. Only the user can
decrypt it. The server stores the blob and never holds the user's private key.

### Blob layout

All fields are concatenated in this order:

| Offset | Length | Field                             |
| ------ | ------ | --------------------------------- |
| 0      | 1      | Format version, `0x01`            |
| 1      | 32     | Ephemeral X25519 public key       |
| 33     | 12     | AES-GCM IV                        |
| 45     | 16     | AES-GCM authentication tag        |
| 61     | n      | Ciphertext (the user share bytes) |

### Key derivation and encryption

1. Generate a fresh ephemeral X25519 key pair for each share.
2. Compute the X25519 shared secret between the ephemeral private key and the user's public key.
3. Derive the AES key with HKDF-SHA256:
   - IKM: the shared secret
   - salt: the ephemeral public key (32 bytes) followed by the user's public key (32 bytes)
   - info: the ASCII string `mpc-wallet/user-share/v1`
   - length: 32 bytes
4. Encrypt with AES-256-GCM, a random 12-byte IV, and associated data equal to the UTF-8 wallet id.

### Dashboard key derivation

The dashboard derives the user's X25519 key pair from a wallet signature, so the user stores
nothing. It asks the wallet for a `personal_sign` signature over this exact message (UTF-8, no
trailing newline):

```
MPC Wallet: derive my user key share encryption key (v1)
```

It takes the SHA-256 of the 65-byte signature as the 32-byte X25519 private key, and sends the
matching public key as
`userEncryptionPublicKey` when the wallet is created. To decrypt, the user repeats the derivation and
reverses the steps above.

### Server share

The server share (party 0) is stored as `server-share.enc`. It uses the same version byte, with
AES-256-GCM under `MPC_MASTER_KEY`, a random IV, and associated data `<walletId>:server-share`. Its
layout is `0x01 || iv(12) || tag(16) || ciphertext`.

## Licence notice

This server depends on `@silencelaboratories/dkls-wasm-ll-node`, which is licensed by Silence
Laboratories for non-commercial use only. Read [NOTICE-SILENCE-LABORATORIES.md](NOTICE-SILENCE-LABORATORIES.md)
for the notice that must accompany any copy or derivative of this software, and the licence text.
