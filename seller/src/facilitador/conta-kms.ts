/**
 * Conta viem cuja chave privada fica na AWS KMS (ECC_SECG_P256K1, SIGN_VERIFY).
 * É a carteira de gas do facilitador próprio: assina as transações de liquidação
 * (transferWithAuthorization) sem que a chave saia da KMS.
 * As funções de DER/s baixo/v são as mesmas da carteira do buyer (agent/src/wallet/kms-signer.ts).
 */
import { GetPublicKeyCommand, SignCommand, type KMSClient } from '@aws-sdk/client-kms';
import {
  bytesToHex,
  getAddress,
  hashMessage,
  hashTypedData,
  keccak256,
  parseSignature,
  recoverAddress,
  serializeSignature,
  serializeTransaction,
  toHex,
  type Hex,
  type LocalAccount,
  type TypedDataDefinition,
} from 'viem';
import { toAccount } from 'viem/accounts';

/** Ordem da curva secp256k1. */
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/**
 * Extrai o endereço Ethereum da chave pública que a KMS devolve (SubjectPublicKeyInfo em DER).
 * O ponto não comprimido são os últimos 65 bytes (0x04 || X || Y); o endereço são os últimos
 * 20 bytes do keccak256(X || Y).
 */
export function addressFromSpki(spki: Uint8Array): `0x${string}` {
  const point = spki.slice(-65);
  if (point.length !== 65 || point[0] !== 0x04) {
    throw new Error('Chave pública inesperada: esperava um ponto secp256k1 não comprimido');
  }
  const hash = keccak256(point.slice(1));
  return getAddress(`0x${hash.slice(-40)}`);
}

/** Lê uma assinatura ECDSA em DER (SEQUENCE { INTEGER r, INTEGER s }). */
export function parseDerSignature(der: Uint8Array): { r: bigint; s: bigint } {
  let i = 0;
  const expect = (tag: number) => {
    if (der[i] !== tag) throw new Error('Assinatura DER inválida');
    i += 1;
  };
  const readLen = () => {
    const first = der[i++] ?? 0;
    if (first < 0x80) return first;
    const n = first & 0x7f;
    let len = 0;
    for (let k = 0; k < n; k++) len = (len << 8) | (der[i++] ?? 0);
    return len;
  };
  const readInt = () => {
    expect(0x02);
    const len = readLen();
    const bytes = der.slice(i, i + len);
    i += len;
    return BigInt(bytesToHex(bytes));
  };
  expect(0x30);
  readLen();
  const r = readInt();
  const s = readInt();
  return { r, s };
}

/** Ethereum só aceita s na metade inferior da curva (EIP-2). A KMS pode devolver qualquer um. */
export function normalizeS(s: bigint): bigint {
  return s > SECP256K1_N / 2n ? SECP256K1_N - s : s;
}

/** Monta a assinatura de 65 bytes, descobrindo o v que recupera o endereço esperado. */
export async function toEthSignature(
  digest: Hex,
  der: Uint8Array,
  expected: `0x${string}`,
): Promise<Hex> {
  const { r, s: rawS } = parseDerSignature(der);
  const s = normalizeS(rawS);
  for (const yParity of [0, 1]) {
    const signature = serializeSignature({
      r: toHex(r, { size: 32 }),
      s: toHex(s, { size: 32 }),
      yParity,
    });
    const recovered = await recoverAddress({ hash: digest, signature });
    if (recovered.toLowerCase() === expected.toLowerCase()) return signature;
  }
  throw new Error('Assinatura da KMS não corresponde ao endereço da carteira');
}

async function assinarDigest(kms: KMSClient, keyId: string, digest: Hex, endereco: `0x${string}`) {
  const res = await kms.send(
    new SignCommand({
      KeyId: keyId,
      Message: Buffer.from(digest.slice(2), 'hex'),
      MessageType: 'DIGEST',
      SigningAlgorithm: 'ECDSA_SHA_256',
    }),
  );
  if (!res.Signature) throw new Error('A KMS não devolveu assinatura');
  return toEthSignature(digest, res.Signature, endereco);
}

export async function criarContaKms(kms: KMSClient, keyId: string): Promise<LocalAccount> {
  const pub = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
  if (pub.KeySpec !== 'ECC_SECG_P256K1' || !pub.PublicKey) {
    throw new Error(
      `A chave ${keyId} precisa ser ECC_SECG_P256K1 (recebido: ${pub.KeySpec ?? '?'})`,
    );
  }
  const address = addressFromSpki(pub.PublicKey);
  return toAccount({
    address,
    signMessage: ({ message }) => assinarDigest(kms, keyId, hashMessage(message), address),
    signTypedData: (td) =>
      assinarDigest(kms, keyId, hashTypedData(td as unknown as TypedDataDefinition), address),
    async signTransaction(tx) {
      const digest = keccak256(serializeTransaction(tx));
      const assinatura = parseSignature(await assinarDigest(kms, keyId, digest, address));
      return serializeTransaction(tx, assinatura);
    },
  });
}
