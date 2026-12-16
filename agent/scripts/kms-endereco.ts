/**
 * Mostra o endereço público da carteira do buyer (chave KMS secp256k1).
 * Uso: KMS_KEY_ID=alias/x402-buyer AWS_REGION=us-east-1 npm run kms:endereco
 */
import { KMSClient } from '@aws-sdk/client-kms';
import { createKmsSigner } from '../src/wallet/kms-signer.js';

const keyId = process.env.KMS_KEY_ID;
if (!keyId) {
  console.error('Defina KMS_KEY_ID (id, ARN ou alias da chave ECC_SECG_P256K1).');
  process.exit(1);
}

const signer = await createKmsSigner(new KMSClient({}), keyId);
console.log(`Endereço do buyer: ${signer.address}`);
console.log('Abasteça em https://faucet.circle.com/ (USDC, Base Sepolia).');
console.log(`Saldo: https://sepolia.basescan.org/address/${signer.address}`);
