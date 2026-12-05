// Dev stand-in for the website's "Create" step: runs Nick's wallet ceremony against SIGNER_URL with a
// throwaway owner key and writes agent-credentials.json (mode 600).
// Usage: SIGNER_URL=http://localhost:3917 pnpm create-wallet [out=./agent-credentials.json]
import { generateKeyPairSync } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const base = process.env.SIGNER_URL;
if (!base) throw new Error('SIGNER_URL is required');
const out = process.argv[2] ?? 'agent-credentials.json';

const post = async (path: string, body: object) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  return r.json() as Promise<any>;
};

const owner = privateKeyToAccount(generatePrivateKey()); // stands in for the user's MetaMask
const { publicKey } = generateKeyPairSync('x25519'); // the user's shard is encrypted to this; dev only, private key discarded
const x = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');

const { challenge } = await post('/auth/challenge', { ownerAddress: owner.address });
const created = await post('/wallets', {
  ownerAddress: owner.address,
  challenge,
  signature: await owner.signMessage({ message: challenge }),
  userEncryptionPublicKey: toHex(x),
});
await writeFile(out, JSON.stringify(created.agentCredentials), { mode: 0o600 });
console.log(`wallet ${created.walletId}\nagent address ${created.address}\nowner (throwaway) ${owner.address}\ncredentials → ${out}`);
