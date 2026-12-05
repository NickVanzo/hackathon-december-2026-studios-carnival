import { ensureAuthorized, personalSign, type EthereumProvider } from "@/lib/ethereum";
import { createWallet, requestChallenge, type CreatedWallet } from "@/lib/mpc-api";
import { deriveUserEncryptionPublicKey, USER_KEY_DERIVATION_MESSAGE } from "@/lib/user-key";

/**
 * Creates an agent wallet for the connected owner.
 *
 * The returned `agentCredentials` exist only in this response. The caller must keep them.
 *
 * @throws MpcApiError when the server rejects a request, or Error for MetaMask and WebCrypto
 *   failures.
 */
export async function createAgentWallet(
  provider: EthereumProvider,
  ownerAddress: string,
): Promise<CreatedWallet> {
  await ensureAuthorized(provider, ownerAddress);
  const challenge = await requestChallenge(ownerAddress);
  const signature = await personalSign(provider, challenge, ownerAddress);
  const derivationSignature = await personalSign(
    provider,
    USER_KEY_DERIVATION_MESSAGE,
    ownerAddress,
  );
  const userEncryptionPublicKey = await deriveUserEncryptionPublicKey(derivationSignature);
  return createWallet({ ownerAddress, challenge, signature, userEncryptionPublicKey });
}
