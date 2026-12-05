# MPC Wallet Server — Design

Date: 2026-12-05 · Deadline context: ETHGlobal Agentic Markets, submissions due 2026-12-06 17:00 UTC.

## Intent

Users create a wallet for an AI agent from a dashboard (MetaMask login, one button). The wallet's
private key is never assembled anywhere: it exists only as 3 threshold shards, any 2 of which can
jointly sign. The agent (through an MCP that a teammate builds) can sign transactions only together
with this server, and the server signs only what the wallet's rules allow. The third shard belongs
to the user, stored encrypted on the server where only the user can decrypt it.

The user is active once, at creation. After that, signing involves only the agent and the server.

This document covers the first slice: the `mpc-server` pnpm subproject with two capabilities —
the creation ceremony and agent-authorized signing.

## Goals

- Real threshold ECDSA (DKLs23), 2-of-3, secp256k1, EVM transactions. No Shamir split, no key
  reconstruction at any point.
- `POST` creation ceremony that produces: server shard (kept), agent shard + agent API key
  (returned once), user shard (encrypted to the user, stored on the server).
- Signing as a genuine 2-party computation between the agent and the server over HTTP. The agent
  runs its own half of the protocol; its shard never leaves it.
- The server decides what it signs: it receives the unsigned transaction, computes the digest
  itself, and evaluates the wallet's policies before contributing to the signature.
- A TypeScript client module (agent side of the protocol) that the MCP can import, and that the
  tests use end to end.

## Non-goals (this slice)

- Policy rules themselves, policy CRUD endpoints, on-chain rules. Only the seam where they plug in.
- The dashboard, the MCP, broadcasting transactions to a chain.
- User-shard recovery flow (decrypting and using shard C). Encryption format is fixed now so the
  dashboard can implement decryption later.
- Key refresh / rotation, multiple agents per wallet, horizontal scaling.

## Anti-goals (failure even if it works)

- The server ever holding two plaintext shards outside the creation ceremony.
- The server signing a digest it did not compute from a transaction it could inspect.
- A pre-signature used twice (leaks the private key — library warning).
- Shards, API keys or session state appearing in logs or error responses.

## Constraints

- pnpm, Node ≥ 22, ESM, TypeScript strict (flags from the global standards), oxlint, oxfmt,
  vitest, `tsc --noEmit`. Exact-pinned dependencies.
- MPC library: `@silencelaboratories/dkls-wasm-ll-node@1.2.0` (DKLs23, Trail of Bits audited).
  **Licence: Silence Laboratories Non-Commercial Use** — the repo must ship their NOTICE text and
  stay public. Verified in a spike: 2-of-3 DKG and signing with parties {0,2} produce a signature
  that recovers to the wallet address; `KeygenSession`/`SignSession`/`Keyshare` serialise with
  `toBytes`/`fromBytes`. Each keyshare is ~250 KB. `combine()` returns `[r, s]` with no recovery
  id: compute v by trying both and matching the wallet address.
- Party ids in messages are the keyshare's `partyId`, not the index among signers.
- Hosted on a single VM the team already has.

## Approaches considered

1. **Server-run ceremony, agent signs as a real party (chosen).** The server runs all three DKG
   parties in one process, encrypts shard C to the user, returns shard B once, keeps shard A.
   Every signature is a true 2-party DKLs23 run between agent and server. Trade-off: the server is
   trusted for the seconds the ceremony runs.
2. **Fully distributed ceremony** (browser runs C, agent runs B, server runs A via a relay). No
   machine ever holds two shards. Rejected: requires the user and agent online together at
   creation, WASM in the dashboard, and a relay — not feasible by the deadline, and the user wants
   to be active only at creation. The protocol code is identical, so this remains an upgrade path.
3. *Dropped:* agent sends its shard to the server per signature — the server would hold two shards,
   no better than Shamir.

## Design

### Parties

| Party id | Holder | Storage |
|---|---|---|
| 0 | Server | On disk, AES-256-GCM encrypted with the server master key |
| 1 | Agent | Returned once at creation; held by the MCP |
| 2 | User | On disk, encrypted to the user's X25519 public key (server cannot decrypt) |

### Creation ceremony — `POST /wallets`

Caller is the dashboard in the user's browser. Proof of ownership: the user signs, with MetaMask, a
server-issued challenge.

1. `POST /auth/challenge` `{ ownerAddress }` → `{ challenge }` — a message containing a random
   single-use nonce and expiry (5 min). Stored in memory.
2. `POST /wallets` `{ ownerAddress, challenge, signature, userEncryptionPublicKey }`
   - Verify the EIP-191 signature recovers `ownerAddress`; consume the nonce (single use).
   - `userEncryptionPublicKey`: 32-byte X25519 public key, hex. The dashboard derives the keypair
     deterministically from a MetaMask `personal_sign` of a fixed message (sha256 of the signature
     → X25519 private key), so the user can re-derive it later without storing anything. The
     server never sees the private key. (Derivation is the dashboard's job; the server only
     validates the public key format.)
   - Run DKG(n=3, t=2) in-process. Check all three shares report the same public key.
   - Shard A → encrypt with master key → store. Shard C → ECIES-encrypt (ephemeral X25519, HKDF-SHA256,
     AES-256-GCM, wallet id as associated data) → store. Plaintext shard C is dropped.
   - Generate agent API key: 32 random bytes; store only its SHA-256 hash.
   - Response (201): `{ walletId, address, agentCredentials }` where `agentCredentials` is one
     self-contained JSON bundle `{ walletId, address, apiKey, keyshare }` (keyshare base64, ~330 KB).
     Shown once; the server keeps no copy of shard B. The dashboard offers it as a file download;
     the MCP loads it from a file path and passes it straight to the client module.
     (Transport from dashboard to MCP is the dashboard's/MCP's concern, not this server's.)
   - One owner may create several wallets. Listing wallets is the next slice.

### Signing — 3 HTTP calls, authenticated with `Authorization: Bearer <agentApiKey>`

The API key authenticates the caller; holding shard B is what lets it complete the signature.
Messages are base64-encoded DKLs23 `Message` payloads with `from`/`to` ids.

Round order, verified in a spike with the server session serialised to bytes between calls and
both sides producing identical `(r, s)` (each step yields exactly one message):

| Agent (local) | HTTP call | Server |
|---|---|---|
| `a1 = createFirstMessage()` | | |
| | 1. `POST /wallets/:id/sign-sessions` `{ transaction, agentMsg1: a1 }` | policy + digest; `s1 = createFirstMessage()`; `s2 = handleMessages([a1])` → `{ sessionId, digest, serverMsg1: s1, serverMsg2: s2 }` |
| `a2 = handleMessages([s1])`; `a3 = handleMessages([s2])` | | |
| | 2. `POST /wallets/:id/sign-sessions/:sessionId/presign` `{ agentMsg2: a2, agentMsg3: a3 }` | `s3 = handleMessages([a2])`; `handleMessages([a3])` (returns none); `s4 = lastMessage(digest)` → `{ serverMsg3: s3, serverMsg4: s4 }` |
| `handleMessages([s3])`; `a4 = lastMessage(digest)`; `combine([s4])` | | |
| | 3. `POST /wallets/:id/sign-sessions/:sessionId/finalize` `{ agentMsg4: a4 }` | `combine([a4])`; verify recovery → `{ signature: { r, s, yParity }, serializedSignedTransaction }`; delete session |

- `transaction`: unsigned EVM transaction, JSON with bigints as decimal strings. Accepted types:
  EIP-1559 and legacy; `chainId` required; any chain id (no allowlist until policies exist).
  The server serialises it, computes `digest = keccak256(serialized)`, and evaluates policies
  before creating its session. Denied → 403 with the rule that denied it.
- The server's own recovery check at finalize is the authority: if `(r, s)` recovers to neither
  candidate address matching the wallet (e.g. the agent used another wallet's keyshare), respond
  with an error and no signature. Never trust the agent's view.

Session rules: in-memory map, keyed by random id, bound to wallet id, TTL 60 s, deleted on
finalize, on any error, and on expiry. A session is never resumed after an error — this is what
guarantees a pre-signature is used at most once. Each call must be in order (create → presign →
finalize); out-of-order calls destroy the session. Concurrent sessions per wallet are allowed,
capped at 5 (builder's call). A restart drops in-flight sessions; that is acceptable.

### Client module (agent side)

`mpc-server` exports a `signTransaction({ baseUrl, credentials, transaction })`
function that runs party 1 through the three calls. It computes the digest locally and refuses to
continue if the server's `digest` differs. The MCP imports this; tests use it against the server
via Fastify `inject` or a real listener.

### Policy seam

`evaluatePolicies(wallet, transaction) → { allowed: true } | { allowed: false, rule, reason }`,
called before the server contributes any signing message. This slice ships with no rules, so it
always allows; rules and their storage come in the next slice. (One function, no plugin system.)

### Storage

File-based, under `DATA_DIR` (default `./data`), one directory per wallet:
`wallet.json` (id, owner address, wallet address, public key, API key hash, created at),
`server-share.enc`, `user-share.enc`. Files written with mode 0600. No database.

### Configuration (env, read once at startup, fail fast)

`MPC_MASTER_KEY` (32-byte hex, required; plain env var on the VM, no KMS, no rotation), `PORT` (default 3000), `DATA_DIR`,
`DASHBOARD_ORIGIN` (CORS allowlist for the browser-called endpoints).

### Stack

Fastify 5 (+ `@fastify/helmet`, `@fastify/cors`), zod for request validation, viem for
transaction serialisation, hashing, signature recovery, node:crypto for AES-GCM / X25519 / HKDF.

### Errors and logging

Generic error bodies (`{ error: "<short code>" }`), never library error text, shard bytes or keys.
Fastify logger with redaction of `authorization`, keyshare and message fields.

### Tests (behaviour, end to end where possible)

- Create wallet → sign an EIP-1559 tx with the client → signature recovers the wallet address and
  `serializedSignedTransaction` parses with the right `from`.
- Bad/missing API key → 401; another wallet's API key → 401/404.
- Agent uses a keyshare from a different wallet → signing fails, no signature.
- Challenge reused, expired, or signed by a different address → rejected.
- Session expired, finalize called twice, round called out of order → rejected; session gone.
- Sixth concurrent session on one wallet → 429.
- Shard C decrypts with the user's X25519 private key; fails with any other key; server-share file
  is not plaintext.
- Malformed transaction / missing chainId / bad public key → 400.

## Left to the builder

Project layout inside `mpc-server/`, module boundaries, the exact JSON encoding of messages, the
README (setup, API, licence notice), npm scripts.
