import { GetPublicKeyCommand, SignCommand, type KMSClient } from '@aws-sdk/client-kms';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { verifyTypedData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import {
  addressFromSpki,
  createKmsSigner,
  normalizeS,
  parseDerSignature,
} from '../src/wallet/kms-signer.js';

// Chave efêmera gerada a cada execução: nenhuma chave privada fica no repositório.
const PRIV = generatePrivateKey();
const privBytes = Buffer.from(PRIV.slice(2), 'hex');
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** Prefixo DER do SubjectPublicKeyInfo de secp256k1, igual ao que a KMS devolve. */
const SPKI_PREFIX = Buffer.from('3056301006072a8648ce3d020106052b8104000a034200', 'hex');

function toDer(r: bigint, s: bigint): Uint8Array {
  const int = (v: bigint) => {
    let hex = v.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    let b = Buffer.from(hex, 'hex');
    if ((b[0] ?? 0) & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
    return Buffer.concat([Buffer.from([0x02, b.length]), b]);
  };
  const body = Buffer.concat([int(r), int(s)]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

/** KMS falsa com uma chave local. Devolve s "alto" quando pedido, como a KMS real pode fazer. */
function fakeKms(opts: { highS?: boolean; keySpec?: string } = {}): KMSClient {
  const pub = secp256k1.getPublicKey(privBytes, false);
  return {
    send: (cmd: unknown) => {
      if (cmd instanceof GetPublicKeyCommand) {
        return Promise.resolve({
          KeySpec: opts.keySpec ?? 'ECC_SECG_P256K1',
          PublicKey: Buffer.concat([SPKI_PREFIX, pub]),
        });
      }
      if (cmd instanceof SignCommand) {
        const digest = cmd.input.Message ?? new Uint8Array();
        const compact = secp256k1.sign(digest, privBytes, { prehash: false });
        const sig = secp256k1.Signature.fromBytes(compact);
        const s = opts.highS ? N - sig.s : sig.s;
        return Promise.resolve({ Signature: toDer(sig.r, s) });
      }
      return Promise.reject(new Error('comando inesperado'));
    },
  } as unknown as KMSClient;
}

const typedData = {
  domain: {
    name: 'USDC',
    version: '2',
    chainId: 84532,
    verifyingContract: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  },
  types: {
    TransferWithAuthorization: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ],
  },
  primaryType: 'TransferWithAuthorization',
  message: {
    from: privateKeyToAccount(PRIV).address,
    to: '0x1111111111111111111111111111111111111111',
    value: 10000n,
    validAfter: 0n,
    validBefore: 9999999999n,
    nonce: `0x${'ab'.repeat(32)}`,
  },
} as const;

describe('kms-signer', () => {
  it('deriva o mesmo endereço de uma chave local', async () => {
    const signer = await createKmsSigner(fakeKms(), 'alias/teste');
    expect(signer.address).toBe(privateKeyToAccount(PRIV).address);
  });

  it.each([false, true])('assina EIP-712 verificável (s alto da KMS = %s)', async (highS) => {
    const signer = await createKmsSigner(fakeKms({ highS }), 'alias/teste');
    const signature = await signer.signTypedData(typedData);
    const ok = await verifyTypedData({ ...typedData, address: signer.address, signature });
    expect(ok).toBe(true);
    // A assinatura é igual à de uma conta local (s normalizado, mesmo v).
    expect(signature).toBe(await privateKeyToAccount(PRIV).signTypedData(typedData));
  });

  it('recusa chave que não é secp256k1', async () => {
    await expect(createKmsSigner(fakeKms({ keySpec: 'RSA_2048' }), 'x')).rejects.toThrow(
      /ECC_SECG_P256K1/,
    );
  });

  it('helpers de DER e s', () => {
    expect(parseDerSignature(toDer(5n, 7n))).toEqual({ r: 5n, s: 7n });
    expect(normalizeS(N - 1n)).toBe(1n);
    expect(normalizeS(1n)).toBe(1n);
    expect(() => parseDerSignature(new Uint8Array([0x31]))).toThrow(/DER/);
    expect(() => addressFromSpki(new Uint8Array(10))).toThrow(/não comprimido/);
  });
});
