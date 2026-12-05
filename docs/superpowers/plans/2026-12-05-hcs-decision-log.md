# HCS Decision Log Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** Let the guardrail MCP record each risk decision on a Hedera Consensus Service topic
through the signer, which holds the Hedera operator key. The MCP holds no Hedera key.

**Architecture:** A new authenticated route `POST /wallets/:id/log` validates a decision and wraps
it in a server envelope (wallet id, wallet address, receive time). A `DecisionPublisher` submits
the envelope to one HCS topic and returns `{ topicId, sequence }`. The publisher is injected into
`buildApp`, so tests use a fake and never touch the network. The agent client gains
`submitDecision`.

**Tech Stack:** existing mpc-server stack, plus `@hiero-ledger/sdk@2.91.0` (Apache-2.0; it is the
current name of the Hedera JS SDK).

**Spec:** `docs/guardrail-mcp-spec.md` (branch `guardrail-mcp-spec`), §2 decisions 13 and 20 and
§7 `POST /log`. This plan adapts that contract to the signer's per-wallet auth: the path is
`/wallets/:id/log` with `Authorization: Bearer <apiKey>`, not `/log`.

## Global Constraints

- All constraints from `docs/superpowers/plans/2026-12-05-mpc-server.md` § Global Constraints
  still apply (exact pins, strict TS, `#src/*.ts` imports, < 40-line functions, zero warnings,
  generic `{ error: code }` bodies, never log or return keys).
- New dependency: `@hiero-ledger/sdk@2.91.0`, exact.
- Env (all three set, or none): `HEDERA_OPERATOR_ID` (e.g. `0.0.12345`), `HEDERA_OPERATOR_KEY`
  (DER hex starting `302`, or `0x`-prefixed 32-byte ECDSA hex), `HEDERA_TOPIC_ID` (e.g.
  `0.0.67890`). Optional `HEDERA_NETWORK` = `testnet` (default) | `mainnet`. Partially set → startup
  error naming the missing variables. None set → the server runs and `/log` answers 503
  `log_unavailable`.
- Constants: `MAX_LOG_MESSAGE_BYTES = 1024` (one HCS chunk), `LOG_RATE_LIMIT = 30` per
  `LOG_RATE_WINDOW_MS = 60_000` per wallet.

## Review Focus

1. A decision whose envelope exceeds 1024 bytes: 400 `decision_too_large`, nothing published.
2. An agent flooding `/log` (each message costs the operator HBAR): the 31st call within 60 s
   gets 429 `rate_limited`, and other wallets are unaffected.
3. The Hedera network failing or rejecting the message: 502 `log_failed`, the error is logged
   with `getErrorMessage`, and nothing about the operator account appears in the response.
4. Only some Hedera variables set: the process refuses to start, and the message names what's
   missing without echoing the key.
5. The shared auth helper is extracted from `sign.ts` without changing sign-route behaviour: the
   existing sign tests must still pass unmodified.

---

### Task 1: Server: config, publisher, `/log` route, topic script

**Files:**
- Modify: `mpc-server/src/config.ts`, `mpc-server/src/config.test.ts`, `mpc-server/src/constants.ts`,
  `mpc-server/src/app.ts`, `mpc-server/src/routes/sign.ts`, `mpc-server/package.json`
- Create: `mpc-server/src/auth/wallet-auth.ts`, `mpc-server/src/logging/decision.ts`,
  `mpc-server/src/logging/publisher.ts`, `mpc-server/src/logging/rate-limit.ts`,
  `mpc-server/src/routes/log.ts`, `mpc-server/src/scripts/create-topic.ts`
- Test: `mpc-server/src/routes/log.test.ts`, `mpc-server/src/logging/decision.test.ts`,
  `mpc-server/src/logging/rate-limit.test.ts`

**Interfaces:**
- `Config` gains `hedera: HederaConfig | null`, where
  `HederaConfig = { operatorId: string; operatorKey: string; topicId: string; network: 'testnet' | 'mainnet' }`.
  IDs are validated with `/^\d+\.\d+\.\d+$/`.
- `authenticateWallet(store: WalletStore, walletId: string, authorization: string | undefined): Promise<WalletRecord>`
  in `src/auth/wallet-auth.ts`: moved from `sign.ts` unchanged. It throws an exported
  `AuthFailure` with `status` 404 (`not_found`) or 401 (`unauthorized`). `sign.ts` uses it.
- `decisionSchema` (zod `strictObject`) in `src/logging/decision.ts`:
  - `ts`: ISO 8601 string (`z.iso.datetime()`)
  - `level`: `'GREEN' | 'AMBER' | 'RED'`
  - `reasons`: string[], at most 10 items, each 1–200 chars
  - `action`: `'swap' | 'blocked'`
  - `side`: `'HBAR->USDC' | 'USDC->HBAR'`
  - `amountIn`: decimal string `/^(0|[1-9]\d*)(\.\d+)?$/`, at most 40 chars
  - `txHash`: `0x` + 64 hex, or `null`
  - `demo`: boolean
- `type Decision = z.output<typeof decisionSchema>`.
- `buildLogEnvelope(wallet: WalletRecord, decision: Decision, receivedAt: Date): string` returns
  `JSON.stringify({ v: 1, walletId, wallet: address, receivedAt: ISO, decision })`.
  `TooLargeError` is thrown when `Buffer.byteLength(envelope, 'utf8') > MAX_LOG_MESSAGE_BYTES`.
- `interface DecisionPublisher { publish(message: string): Promise<{ topicId: string; sequence: number }>; close(): Promise<void> }`
  in `src/logging/publisher.ts`. `createHederaPublisher(config: HederaConfig): DecisionPublisher`:
  - `Client.forTestnet()` or `Client.forMainnet()`, then `setOperator(AccountId.fromString(id), key)`.
  - The key is `PrivateKey.fromStringDer` when it starts with `302`, else `PrivateKey.fromStringECDSA`.
  - `new TopicMessageSubmitTransaction({ topicId, message }).execute(client)`, then `getReceipt`.
  - `sequence = receipt.topicSequenceNumber.toNumber()`.
  - `close()` calls `client.close()`.
- `class RateLimiter { constructor(limit: number, windowMs: number, now?: () => number); tryAcquire(key: string): boolean }`:
  a fixed window per key that prunes expired keys.
- `buildApp(config, { now?, logger?, publisher? })`: `publisher` overrides; otherwise the app
  uses `createHederaPublisher(config.hedera)` when `config.hedera` is set, else `null`. It is
  closed in `onClose`.
- Route `POST /wallets/:id/log` with body `{ decision }`, applying these checks in order:
  1. Auth (404/401).
  2. Body schema: 400 `invalid_request`.
  3. Publisher is `null`: 503 `log_unavailable`.
  4. Rate limit: 429 `rate_limited`.
  5. Envelope too large: 400 `decision_too_large`.
  6. Publish throws: 502 `log_failed`.
  7. Otherwise 200 `{ topicId, sequence }`, built field by field.
- `pnpm create-topic` (`tsx src/scripts/create-topic.ts`): reads `HEDERA_OPERATOR_ID`,
  `HEDERA_OPERATOR_KEY`, optional `HEDERA_NETWORK` and creates a topic with
  `setSubmitKey(operatorKey.publicKey)` and memo `mpc-wallet guardrail decisions`. It prints only
  the topic ID and its HashScan URL (`https://hashscan.io/<network>/topic/<id>`) and exits non-zero
  with the error message on failure. It is not unit-tested; keep it under 40 lines.

- [ ] **Step 1: Write failing tests:**
  - **config:**
    - all three Hedera variables → `hedera` is set, with network `testnet`
    - none → `null`
    - only `HEDERA_OPERATOR_ID` → throws, and the message names `HEDERA_OPERATOR_KEY` and
      `HEDERA_TOPIC_ID` but not the value of any key
    - bad id `12345` → throws
    - `HEDERA_NETWORK=previewnet` → throws
  - **decision:**
    - a valid decision parses
    - `level: 'PURPLE'`, 11 reasons, `txHash: '0x12'` or an extra field → each rejected
    - `buildLogEnvelope` returns parseable JSON with `v: 1`, the wallet id and the address
    - an envelope over 1024 bytes throws `TooLargeError`
  - **rate-limit:**
    - 30 acquires → true, the 31st → false
    - another key still true
    - after advancing the clock 60 001 ms → true again
  - **route** (fake publisher that records messages and returns `{ topicId: '0.0.777', sequence: n }`;
    wallet from `createWallet`):
    - happy path → 200 `{ topicId: '0.0.777', sequence: 1 }`, and the recorded message parses
      with `walletId` and `decision.level`
    - no or wrong key → 401
    - unknown wallet → 404
    - bad body → 400
    - app built without a publisher and without `config.hedera` → 503 `log_unavailable`
    - 31 calls → the last is 429
    - a fake publisher that throws `new Error('INVALID_SIGNATURE operator 0.0.12345')` → 502
      `{ error: 'log_failed' }`, and the body does not contain `0.0.12345`
    - 10 reasons of 200 chars → 400 `decision_too_large`
- [ ] **Step 2:** Run the tests and confirm they FAIL.
- [ ] **Step 3:** Implement. Extract `authenticateWallet` from `sign.ts`. `pnpm test src/routes/sign.test.ts`
  must still pass unmodified.
- [ ] **Step 4:** Run the full gate and confirm it is clean.
- [ ] **Step 5:** Commit `Add HCS decision log endpoint`.

### Task 2: Client `submitDecision`, README, integration doc

**Files:**
- Modify: `mpc-server/src/client.ts`, `mpc-server/src/index.ts`, `mpc-server/src/client.test.ts`,
  `mpc-server/README.md`, `docs/mpc-signer-integration.md`

**Interfaces:**
- `submitDecision(params: { baseUrl: string; credentials: AgentCredentials; decision: DecisionJson; fetch?: typeof fetch }): Promise<{ topicId: string; sequence: number }>`:
  - It reuses `client.ts`'s transport, `SigningError` and credential/baseUrl checks, without
    duplicating them.
  - It validates the response with zod.
  - Non-2xx → `SigningError(status, code)`.
  - `DecisionJson = z.input<typeof decisionSchema>`, exported from `index.ts` with `submitDecision`.
- [ ] **Step 1: Write failing tests** (real listener and fake publisher, as in Task 1):
  - happy path returns `{ topicId: '0.0.777', sequence: 1 }`
  - wrong key → `SigningError` with status 401
  - server without a publisher → `SigningError` with status 503 and code `log_unavailable`
- [ ] **Step 2:** Run the tests and confirm they FAIL. **Step 3:** Implement.
  **Step 4:** Run the gate and confirm it passes.
- [ ] **Step 5: README:**
  - Add the Hedera env vars to the env table.
  - Add the `/log` endpoint to the HTTP API section, with request, response and every error code.
  - Add a "Decision log" section: what the envelope contains, the 1024-byte limit, the rate limit,
    how to create the topic with `pnpm create-topic`, and that HashScan shows messages at
    `https://hashscan.io/testnet/topic/<id>`.
- [ ] **Step 6: Integration doc** (`docs/mpc-signer-integration.md`):
  - Change the intro line "`POST /log` is not covered here" to say it is covered in §5.
  - Add "## 5. Log decisions with `submitDecision`, not `POST /log`": a code sample, the decision
    fields, the response, and the error codes 400/401/404/429/502/503.
  - Say that `POST /log`'s `{ decision }` body shape is unchanged, but the path is per-wallet and
    authenticated with the same API key.
- [ ] **Step 7:** Run the full gate and `prek run --all-files`, then commit
  `Add decision log client and docs`.
