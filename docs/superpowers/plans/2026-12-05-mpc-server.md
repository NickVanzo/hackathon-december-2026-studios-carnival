# MPC Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pnpm/TypeScript HTTP server that creates 2-of-3 DKLs23 threshold wallets and co-signs EVM transactions with an agent that runs its own half of the protocol.

**Architecture:** Fastify app built by `buildApp(config)`. Creation runs all three DKG parties in-process, stores the server share encrypted with a master key and the user share ECIES-encrypted to the user, and returns the agent share once. Signing is a 3-call HTTP exchange between the exported client (party 1) and the server (party 0), with server-computed digests and an in-memory, single-use session store.

**Tech Stack:** Node ≥ 22, ESM, TypeScript strict, pnpm, Fastify 5, zod 4, viem 2, `@silencelaboratories/dkls-wasm-ll-node@1.2.0`, node:crypto, vitest, oxlint, oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-05-mpc-server-design.md` — read it before starting any task.

## Global Constraints

- Everything lives in `mpc-server/` (standalone pnpm project, not a root workspace). Work on branch `feat/mpc-server`.
- Exact-pinned deps (no `^`/`~`): `fastify@5.12.8`, `@fastify/helmet@13.2.1`, `@fastify/cors@11.4.3`, `viem@2.58.10`, `zod@4.6.7`, `@silencelaboratories/dkls-wasm-ll-node@1.2.0`; dev: `typescript@7.0.2`, `vitest@5.1.2`, `oxlint@1.96.0`, `oxfmt@0.81.0`, `tsx@4.23.15`, `@types/node@26.6.11`. If `typescript@7.0.2` cannot type-check the project, fall back to the latest 6.x and say so in the task report.
- `"type": "module"`, `"engines": { "node": ">=22" }`. tsconfig enables: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `isolatedModules`.
- Absolute imports only: use the package `imports` field (`"#src/*": "./src/*"`) — no `../` imports.
- Functions < 40 lines, ≤ 5 positional params, 100-char lines. Zero warnings from `tsc --noEmit`, `oxlint`, `oxfmt --check`, `vitest`.
- Tests colocated as `src/**/*.test.ts`. Test behaviour, not internals. Only mock time.
- The DKLs package is CommonJS: import it as a default import (`import dkls from '@silencelaboratories/dkls-wasm-ll-node'`) and destructure. Message party ids are the keyshare's `partyId`. WASM objects passed into `handleMessages` are consumed; call `.free()` on objects you keep but no longer need on error paths.
- Constants (put in `src/constants.ts`): `PARTIES = 3`, `THRESHOLD = 2`, `SERVER_PARTY = 0`, `AGENT_PARTY = 1`, `USER_PARTY = 2`, `CHAIN_PATH = 'm'`, `CHALLENGE_TTL_MS = 300_000`, `SESSION_TTL_MS = 60_000`, `MAX_SESSIONS_PER_WALLET = 5`, `BODY_LIMIT_BYTES = 524_288`.
- Never log or return shards, API keys, master key, session bytes, or library error text. Error bodies are `{ "error": "<snake_case_code>" }`.
- Commit at the end of each task with an imperative ≤ 72-char subject and the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Two concurrent calls on one sign session** (e.g. two `presign` at once): exactly one may proceed; a pre-signature must never be used twice. Test lives in Task 7.
2. **Garbage or truncated protocol messages** (valid base64, wrong bytes): 400, session destroyed, process keeps serving. Test in Task 7.
3. **Server restart**: a wallet created before restart (same `DATA_DIR` + master key) still signs; a different master key gives a clear error, not a corrupt signature. Test in Task 8.
4. **Wallet id path traversal** (`..%2F..`, non-UUID ids) on any `:id` route or store call: 404, no file outside `DATA_DIR` touched. Tests in Tasks 4 and 7.
5. **Oversized request bodies** (> 512 KiB): 413 before any handler runs. Test in Task 6.

---

### Task 1: Project scaffold, config, tooling

**Files:**
- Create: `mpc-server/package.json`, `mpc-server/tsconfig.json`, `mpc-server/.oxlintrc.json`, `mpc-server/vitest.config.ts`, `mpc-server/pnpm-workspace.yaml`, `mpc-server/.gitignore`, `.pre-commit-config.yaml` (repo root), `mpc-server/src/constants.ts`, `mpc-server/src/config.ts`
- Test: `mpc-server/src/config.test.ts`

**Interfaces:**
- Produces: `type Config = { masterKey: Buffer; port: number; dataDir: string; dashboardOrigin: string }`; `loadConfig(env: NodeJS.ProcessEnv): Config` — throws `Error` with a message naming the variable and the expected format.
- Produces: scripts `test` (`vitest run`), `typecheck` (`tsc --noEmit`), `lint` (`oxlint`), `format` / `format:check` (oxfmt), `dev` (`tsx watch src/server.ts`), `start` (`tsx src/server.ts`).

- [ ] **Step 1:** `pnpm init` in `mpc-server/`, add deps from Global Constraints. In `pnpm-workspace.yaml` set `minimumReleaseAge: 1440` and `ignoreScripts: true` (DKLs ships no install scripts). `.gitignore`: `node_modules`, `data`, `.env`. oxlint: enable `typescript`, `import`, `unicorn` plugins. Root `.pre-commit-config.yaml` with local hooks running `pnpm -C mpc-server lint`, `format:check`, `typecheck`; run `prek install`.
- [ ] **Step 2: Write failing tests** in `config.test.ts`:
  - valid env (`MPC_MASTER_KEY` = 64 hex chars, `DASHBOARD_ORIGIN=http://localhost:5173`) → `masterKey.length === 32`, `port === 3000`, `dataDir` ends with `/data`.
  - `PORT=8080`, `DATA_DIR=/tmp/x` respected.
  - missing `MPC_MASTER_KEY` → throws matching `/MPC_MASTER_KEY/`; 63 hex chars → throws; non-hex 64 chars → throws.
  - missing `DASHBOARD_ORIGIN` → throws `/DASHBOARD_ORIGIN/`; `PORT=abc` → throws `/PORT/`.
- [ ] **Step 3:** Run `pnpm test` → FAIL (module missing).
- [ ] **Step 4:** Implement `loadConfig` and `constants.ts`.
- [ ] **Step 5:** `pnpm test && pnpm typecheck && pnpm lint && pnpm format:check` → all clean.
- [ ] **Step 6:** Commit `Scaffold mpc-server project with config loading`.

### Task 2: Encryption — at rest and to the user

**Files:**
- Create: `mpc-server/src/crypto/at-rest.ts`, `mpc-server/src/crypto/user-share.ts`
- Test: `mpc-server/src/crypto/at-rest.test.ts`, `mpc-server/src/crypto/user-share.test.ts`

**Interfaces:**
- Produces: `encryptAtRest(key: Buffer, plaintext: Uint8Array, aad: string): Buffer`; `decryptAtRest(key: Buffer, blob: Buffer, aad: string): Buffer` (throws on tamper/wrong key/wrong aad).
- Produces: `parseX25519PublicKey(hex: string): Buffer` (throws unless exactly 32 bytes of hex, optional `0x`); `encryptForUser(recipientPublicKey: Buffer, plaintext: Uint8Array, aad: string): Buffer`; `decryptForUser(recipientPrivateKey: Buffer, blob: Buffer, aad: string): Buffer`.

Formats (fixed — the dashboard will implement decryption from this):
- At rest: `0x01 ‖ iv(12) ‖ tag(16) ‖ ciphertext`, AES-256-GCM.
- To user: `0x01 ‖ ephemeralPub(32) ‖ iv(12) ‖ tag(16) ‖ ciphertext`. Shared secret = X25519(ephemeral, recipient). Key = HKDF-SHA256(ikm = shared, salt = ephemeralPub ‖ recipientPub, info = `"mpc-wallet/user-share/v1"`, 32 bytes). AES-256-GCM with `aad`. Raw X25519 keys go into node:crypto via JWK (`{ kty: 'OKP', crv: 'X25519', x, d? }`).

- [ ] **Step 1: Write failing tests:**
  - round-trip at rest; output does not contain the plaintext bytes; first byte `0x01`.
  - decrypt with other key / other aad / one flipped ciphertext bit → throws.
  - user-share: generate an X25519 pair in the test (`generateKeyPairSync('x25519')`, export raw via JWK), round-trip; two encryptions of the same plaintext differ; decrypt with a different private key → throws; with wrong aad → throws.
  - `parseX25519PublicKey`: accepts 64 hex and `0x`-prefixed; rejects 62 hex, 66 hex, non-hex.
- [ ] **Step 2:** `pnpm test src/crypto` → FAIL.
- [ ] **Step 3:** Implement both modules.
- [ ] **Step 4:** `pnpm test src/crypto` → PASS; typecheck/lint clean.
- [ ] **Step 5:** Commit `Add at-rest and user-share encryption`.

### Task 3: MPC core — DKG, wire messages, addresses, signature assembly

**Files:**
- Create: `mpc-server/src/mpc/dkg.ts`, `mpc-server/src/mpc/wire.ts`, `mpc-server/src/mpc/signature.ts`
- Test: `mpc-server/src/mpc/mpc.test.ts`

**Interfaces:**
- Produces: `runDkg(): { shares: [Uint8Array, Uint8Array, Uint8Array]; publicKey: Uint8Array }` — shares are `Keyshare.toBytes()` indexed by party id; throws if the three shares disagree on `publicKey`. Round order is the 4-round sequence in the spec's spike (createFirstMessage → handle broadcast → chain-code commitments → handle P2P → handle P2P with commitments → handle broadcast).
- Produces: `type WireMessage = { from: number; to: number | null; payload: string }` (payload base64); `toWire(m: Message): WireMessage`; `fromWire(w: WireMessage): Message`; zod `wireMessageSchema` (from/to ints 0–2, payload non-empty base64, max 200 000 chars).
- Produces: `addressFromPublicKey(compressed: Uint8Array): Address` (decompress via `@noble/curves` already shipped with viem, then `publicKeyToAddress`); `assembleSignature(r: Uint8Array, s: Uint8Array, digest: Hex, expected: Address): Promise<{ r: Hex; s: Hex; yParity: 0 | 1 }>` — tries yParity 0 and 1 with `recoverAddress`; throws `SignatureMismatchError` if neither matches.

- [ ] **Step 1: Write failing tests** (the test runs both sign parties locally with `SignSession`, using the round table from the spec):
  - `runDkg()` returns 3 shares; `Keyshare.fromBytes(shares[i]).partyId === i`; address is a valid checksummed address.
  - signing a fixed digest with shares {0,1} and with {0,2} → `assembleSignature` returns a signature that `recoverAddress` maps to `addressFromPublicKey(publicKey)`.
  - `assembleSignature` with an `expected` address from a different DKG → rejects with `SignatureMismatchError`.
  - `fromWire(toWire(m))` preserves `from_id`, `to_id`, payload bytes; schema rejects `from: 3`, non-base64 payload, payload > 200 000 chars.
- [ ] **Step 2:** `pnpm test src/mpc` → FAIL.
- [ ] **Step 3:** Implement the three modules.
- [ ] **Step 4:** `pnpm test src/mpc` → PASS (DKG takes ~1 s; set a 20 s test timeout if needed).
- [ ] **Step 5:** Commit `Add DKLs23 DKG, wire format and signature assembly`.

### Task 4: Wallet store and API keys

**Files:**
- Create: `mpc-server/src/wallets/store.ts`, `mpc-server/src/auth/api-key.ts`
- Test: `mpc-server/src/wallets/store.test.ts`, `mpc-server/src/auth/api-key.test.ts`

**Interfaces:**
- Produces: `type WalletRecord = { id: string; ownerAddress: Address; address: Address; publicKey: Hex; apiKeyHash: string; createdAt: string }`.
- Produces: `class WalletStore { constructor(dataDir: string, masterKey: Buffer); save(record: WalletRecord, serverShare: Uint8Array, userShareEncrypted: Buffer): Promise<void>; get(id: string): Promise<WalletRecord | null>; loadServerShare(id: string): Promise<Uint8Array> }` — files `<dataDir>/<id>/wallet.json`, `server-share.enc` (via `encryptAtRest`, aad `` `${id}:server-share` ``), `user-share.enc`; dirs 0700, files 0600. `get`/`loadServerShare` return `null`/throw `WalletNotFoundError` for any id that is not a UUID v4 — checked before any path is built.
- Produces: `generateApiKey(): string` (32 random bytes, base64url, prefix `mpck_`); `hashApiKey(key: string): string` (sha256 hex); `apiKeyMatches(key: string, hash: string): boolean` (`timingSafeEqual`).

- [ ] **Step 1: Write failing tests** (temp dir per test):
  - save then get returns an equal record; `loadServerShare` returns original bytes; `server-share.enc` file bytes do not contain the share; file mode `0o600`.
  - `get('../../etc')`, `get('not-a-uuid')`, unknown UUID → `null`; `loadServerShare('..%2F..')` → throws `WalletNotFoundError`; nothing created outside the temp dir.
  - a second `WalletStore` with a different master key → `loadServerShare` throws.
  - API key: starts with `mpck_`, two keys differ, `apiKeyMatches` true for own key, false for another key and for empty string.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS, lint clean.
- [ ] **Step 5:** Commit `Add file-based wallet store and API keys`.

### Task 5: Challenges, transactions, policy seam

**Files:**
- Create: `mpc-server/src/auth/challenges.ts`, `mpc-server/src/transactions.ts`, `mpc-server/src/policies.ts`
- Test: `mpc-server/src/auth/challenges.test.ts`, `mpc-server/src/transactions.test.ts`

**Interfaces:**
- Produces: `class ChallengeStore { constructor(now?: () => number); issue(ownerAddress: Address): string; verifyAndConsume(ownerAddress: Address, challenge: string, signature: Hex): Promise<boolean> }`. Challenge text is exactly:
  ```
  MPC Wallet: create wallet
  Owner: <checksummed address>
  Nonce: <32 hex chars>
  Expires: <ISO 8601>
  ```
  Stored keyed by nonce with owner + expiry; addresses normalised with `getAddress`. `verifyAndConsume` deletes the nonce on every call (success or failure) and uses viem `verifyMessage`. Expired entries are pruned on `issue`.
- Produces: `unsignedTransactionSchema` (zod, discriminated on `type`):
  - `eip1559`: `chainId` (positive int), `nonce` (int ≥ 0), `to?` (address), `value`, `gas`, `maxFeePerGas`, `maxPriorityFeePerGas` (decimal strings → bigint), `data?` (hex).
  - `legacy`: same base with `gasPrice` instead of the two fee fields.
  - `type UnsignedTransactionJson = z.input<typeof unsignedTransactionSchema>`.
- Produces: `parseTransaction(json: unknown): TransactionSerializable` (throws `ZodError`); `transactionDigest(tx: TransactionSerializable): Hex` = `keccak256(serializeTransaction(tx))`; `serializeSigned(tx, sig: { r: Hex; s: Hex; yParity: 0 | 1 }): Hex`.
- Produces: `type PolicyDecision = { allowed: true } | { allowed: false; rule: string; reason: string }`; `evaluatePolicies(wallet: WalletRecord, tx: TransactionSerializable): PolicyDecision` — returns `{ allowed: true }` (no rules yet).

- [ ] **Step 1: Write failing tests:**
  - challenge: sign with a viem `privateKeyToAccount` → `true`; same challenge again → `false`; signature from another account → `false`; after advancing the injected clock 300 001 ms → `false`; issue with lowercase address, verify with checksummed → `true`; challenge text for owner A verified as owner B → `false`.
  - transactions: valid eip1559 and legacy parse; missing `chainId` / `value: "-1"` / `value: "1.5"` / unknown `type` → throw; `transactionDigest` equals `keccak256(serializeTransaction(...))`; signing that digest with a local viem account and `serializeSigned` → `recoverTransactionAddress` returns that account, for both types.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `Add ownership challenges, transaction parsing and policy seam`.

### Task 6: App, creation endpoints, server entry

**Files:**
- Create: `mpc-server/src/app.ts`, `mpc-server/src/routes/wallets.ts`, `mpc-server/src/errors.ts`, `mpc-server/src/server.ts`
- Test: `mpc-server/src/routes/wallets.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: `buildApp(config: Config, options?: { now?: () => number }): Promise<FastifyInstance>` — registers helmet, CORS (origin = `config.dashboardOrigin` only), `bodyLimit: BODY_LIMIT_BYTES`, logger redacting `req.headers.authorization` and never logging bodies; decorates nothing global except the stores it creates.
- Produces: `getErrorMessage(err: unknown): string` in `errors.ts` (for logs only, never responses).
- Produces routes:
  - `POST /auth/challenge` `{ ownerAddress }` → 200 `{ challenge }`; bad address → 400 `invalid_request`.
  - `POST /wallets` `{ ownerAddress, challenge, signature, userEncryptionPublicKey }` → 201 `{ walletId, address, agentCredentials: { walletId, address, apiKey, keyshare } }`; bad body / bad public key → 400 `invalid_request`; failed challenge → 401 `invalid_challenge`. Response built field by field.
  - `type AgentCredentials` exported from `routes/wallets.ts`.
- `server.ts`: `loadConfig(process.env)` → `buildApp` → `listen({ port, host: '0.0.0.0' })`.

- [ ] **Step 1: Write failing tests** (`app.inject`, temp `DATA_DIR`, viem account as owner, X25519 pair for the user):
  - happy path → 201; `agentCredentials.address === address`; `Keyshare.fromBytes(base64 keyshare).partyId === 1`; `<dataDir>/<walletId>/user-share.enc` decrypts with the user's private key (aad `walletId`) to a keyshare with `partyId === 2`; the record's `apiKeyHash === hashApiKey(apiKey)`.
  - reused challenge → 401; signature by another account → 401; `userEncryptionPublicKey` of 31 bytes → 400; missing fields → 400.
  - body of 600 000 bytes to `POST /wallets` → 413.
  - CORS: preflight from `DASHBOARD_ORIGIN` gets `access-control-allow-origin`; from `http://evil.test` does not.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Manual: `MPC_MASTER_KEY=$(openssl rand -hex 32) DASHBOARD_ORIGIN=http://localhost:5173 pnpm start` → listens on 3000; Ctrl-C.
- [ ] **Step 6:** Commit `Add wallet creation ceremony endpoints`.

### Task 7: Signing sessions and endpoints

**Files:**
- Create: `mpc-server/src/signing/sessions.ts`, `mpc-server/src/routes/sign.ts`
- Modify: `mpc-server/src/app.ts` (register sign routes)
- Test: `mpc-server/src/signing/sessions.test.ts`, `mpc-server/src/routes/sign.test.ts`

**Interfaces:**
- Produces: `type SessionState = { walletId: string; address: Address; digest: Hex; transaction: TransactionSerializable; stage: 'awaiting_presign' | 'awaiting_finalize'; session: Uint8Array }` (session = `SignSession.toBytes()`).
- Produces: `class SignSessionStore { constructor(now?: () => number); create(state: SessionState): string | null` (null when the wallet already has `MAX_SESSIONS_PER_WALLET` live sessions); `take(id: string, walletId?: string): SessionState | null` (removes it — callers re-`put` on success); `put(id: string, state: SessionState): void }`. Expired sessions (`SESSION_TTL_MS` from creation) are never returned and are pruned on `create`. `take`-then-`put` is what makes concurrent calls safe: the second caller finds nothing.
- Produces routes (all require `Authorization: Bearer <apiKey>` matching the wallet's `apiKeyHash`, else 401 `unauthorized`; unknown/non-UUID wallet → 404 `not_found`):
  - `POST /wallets/:id/sign-sessions` `{ transaction, agentMsg1 }` → 200 `{ sessionId, digest, serverMsg1, serverMsg2 }`; bad tx → 400; policy denial → 403 `{ error: 'policy_denied', rule, reason }`; cap reached → 429 `too_many_sessions`.
  - `POST /wallets/:id/sign-sessions/:sessionId/presign` `{ agentMsg2, agentMsg3 }` → 200 `{ serverMsg3, serverMsg4 }`.
  - `POST /wallets/:id/sign-sessions/:sessionId/finalize` `{ agentMsg4 }` → 200 `{ signature: { r, s, yParity }, serializedSignedTransaction }`; signature mismatch → 422 `signature_mismatch`.
  - Unknown/expired/consumed session or wrong stage → 404 `session_not_found` (session destroyed). Any library error → 400 `protocol_error`, session destroyed. Server share fails to decrypt (e.g. master key changed) → 500 `internal_error`, logged via `getErrorMessage`.
  - Note: session routes are nested under `/wallets/:id/` (a refinement of the spec's paths) so auth always resolves the wallet from the URL.
- Server-side round handling follows the spec's round table exactly; assert each `handleMessages` returns the expected count (1, or 0 for `a3`) else `protocol_error`.

- [ ] **Step 1: Write failing tests** for `SignSessionStore`: create/take/put; second `take` → null; expired → null after clock advance 60 001 ms; 6th `create` for one wallet → null, other wallet still allowed.
- [ ] **Step 2: Write failing route tests.** These drive party 1 by hand with `SignSession` in the test (the client comes in Task 8), using a wallet created via the Task 6 endpoint:
  - full happy path → signed tx; `recoverTransactionAddress` = wallet address.
  - no / wrong / another wallet's API key → 401; `:id = ..%2F..` → 404.
  - agent uses a keyshare from a different wallet → finalize 422 or protocol 400, never 200.
  - finalize before presign → 404; finalize twice → second 404; presign after 60 001 ms → 404.
  - **two concurrent `presign` requests** on one session (`Promise.all`) → exactly one 200.
  - `agentMsg2` with valid base64 random bytes → 400 `protocol_error`; then a valid finalize on that session → 404; a fresh session on the same wallet still completes.
  - 6 sessions opened → 6th → 429.
- [ ] **Step 3:** run → FAIL. **Step 4:** implement. **Step 5:** run → PASS.
- [ ] **Step 6:** Commit `Add two-party signing sessions and endpoints`.

### Task 8: Agent client, restart test, README and licence notice

**Files:**
- Create: `mpc-server/src/client.ts`, `mpc-server/src/index.ts`, `mpc-server/README.md`, `mpc-server/NOTICE-SILENCE-LABORATORIES.md`
- Modify: `mpc-server/package.json` (`exports: { ".": "./src/index.ts" }`)
- Test: `mpc-server/src/client.test.ts`

**Interfaces:**
- Consumes: `AgentCredentials` (Task 6), `UnsignedTransactionJson`, `parseTransaction`, `transactionDigest` (Task 5), wire helpers (Task 3).
- Produces: `signTransaction(params: { baseUrl: string; credentials: AgentCredentials; transaction: UnsignedTransactionJson; fetch?: typeof fetch }): Promise<{ signature: { r: Hex; s: Hex; yParity: 0 | 1 }; serializedSignedTransaction: Hex }>`. Computes the digest locally and throws `DigestMismatchError` before sending round 2 if the server's digest differs. Throws `SigningError` with the HTTP status and server error code on non-2xx. `baseUrl` is caller config (the MCP's own setting), not user input — require `http:`/`https:` scheme and build paths with `new URL()`.
- `index.ts` exports: `signTransaction`, `DigestMismatchError`, `SigningError`, types `AgentCredentials`, `UnsignedTransactionJson`.

- [ ] **Step 1: Write failing tests** (real listener on port 0, real `fetch`):
  - create wallet → `signTransaction` for an eip1559 and a legacy tx → `recoverTransactionAddress` = wallet address.
  - a `fetch` wrapper that rewrites the server's `digest` → `DigestMismatchError`, no presign request sent.
  - wrong API key → `SigningError` with status 401.
  - **restart:** close the app, `buildApp` again with same config → signing still works; `buildApp` with a different master key → `SigningError` (5xx or 400), no signature.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** README: what it is (2-of-3 DKLs23, party table), setup (`pnpm install`, env vars, `pnpm start`), API reference for the 5 endpoints with request/response shapes, the user-share encryption format and how the dashboard derives the X25519 key (sha256 of a MetaMask `personal_sign` signature over a fixed message), trust model (server trusted during the ceremony only), and the licence notice. `NOTICE-SILENCE-LABORATORIES.md`: the exact notice text required by §1.1(c) of the package's `LICENSE.md`, including the copyright line, conditions and disclaimer.
- [ ] **Step 6:** Full gate: `pnpm test && pnpm typecheck && pnpm lint && pnpm format:check && prek run --all-files` → all clean.
- [ ] **Step 7:** Commit `Add agent signing client, README and licence notice`.
