import { GetPublicKeyCommand, SignCommand, type KMSClient } from '@aws-sdk/client-kms';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  parseTransaction,
  recoverMessageAddress,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  type TransactionSerialized,
} from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { criarContaKms, normalizeS } from '../src/facilitador/conta-kms.js';
import { criarFacilitador } from '../src/facilitador/index.js';
import { criarFacilitadorLocal } from '../src/facilitador/local.js';
import { PAY_TO } from './helpers.js';

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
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

/** KMS falsa com chave efêmera; devolve s "alto" como a KMS real pode fazer. */
function fakeKms(keySpec = 'ECC_SECG_P256K1'): KMSClient {
  const priv = Buffer.from(generatePrivateKey().slice(2), 'hex');
  const pub = secp256k1.getPublicKey(priv, false);
  return {
    send: (cmd: unknown) => {
      if (cmd instanceof GetPublicKeyCommand) {
        return Promise.resolve({ KeySpec: keySpec, PublicKey: Buffer.concat([SPKI_PREFIX, pub]) });
      }
      if (cmd instanceof SignCommand) {
        const sig = secp256k1.Signature.fromBytes(
          secp256k1.sign(cmd.input.Message ?? new Uint8Array(), priv, { prehash: false }),
        );
        return Promise.resolve({ Signature: toDer(sig.r, N - sig.s) });
      }
      return Promise.reject(new Error('comando inesperado'));
    },
  } as unknown as KMSClient;
}

describe('conta de gas na KMS', () => {
  it('assina transação EIP-1559 que recupera o próprio endereço, com s baixo', async () => {
    const conta = await criarContaKms(fakeKms(), 'alias/teste');
    const assinada = (await conta.signTransaction({
      chainId: 84532,
      type: 'eip1559',
      to: PAY_TO,
      data: '0x1234',
      nonce: 3,
      gas: 90_000n,
      maxFeePerGas: 2_000_000n,
      maxPriorityFeePerGas: 1_000n,
    })) as TransactionSerialized;
    expect(await recoverTransactionAddress({ serializedTransaction: assinada })).toBe(
      conta.address,
    );
    const s = BigInt(parseTransaction(assinada).s ?? '0x0');
    expect(s).toBe(normalizeS(s));
  });

  it('assina mensagem e typed data', async () => {
    const conta = await criarContaKms(fakeKms(), 'alias/teste');
    const assinatura = await conta.signMessage({ message: 'ping' });
    expect(await recoverMessageAddress({ message: 'ping', signature: assinatura })).toBe(
      conta.address,
    );
    const td = {
      domain: { name: 'USDC', version: '2', chainId: 84532 },
      types: { Ping: [{ name: 'n', type: 'uint256' }] },
      primaryType: 'Ping',
      message: { n: 1n },
    } as const;
    const sig = await conta.signTypedData(td);
    expect(await recoverTypedDataAddress({ ...td, signature: sig })).toBe(conta.address);
  });

  it('recusa chave que não é secp256k1', async () => {
    await expect(criarContaKms(fakeKms('ECC_NIST_P256'), 'x')).rejects.toThrow('ECC_SECG_P256K1');
  });
});

describe('escolha do facilitador', () => {
  const base = { PAY_TO_ADDRESS: PAY_TO };

  it('usa o facilitador HTTP quando não há chave de gas', async () => {
    const f = await criarFacilitador(loadConfig(base), fakeKms());
    expect(f.descricao).toBe('https://x402.org/facilitator');
  });

  it('vira facilitador próprio na Base Sepolia com a chave de gas', async () => {
    const f = await criarFacilitador(
      loadConfig({
        ...base,
        FACILITATOR_KMS_KEY_ID: 'alias/gas',
        BASE_SEPOLIA_RPC: 'https://rpc.exemplo',
      }),
      fakeKms(),
    );
    expect(f.descricao).toMatch(/^próprio \(gas pago por 0x[0-9a-fA-F]{40}\)$/);
    const suportado = await f.cliente.getSupported();
    expect(suportado.kinds).toContainEqual(
      expect.objectContaining({ x402Version: 2, scheme: 'exact', network: 'eip155:84532' }),
    );
  });

  it('recusa outra rede', async () => {
    const conta = await criarContaKms(fakeKms(), 'x');
    expect(() => criarFacilitadorLocal({ conta, rede: 'eip155:8453' })).toThrow('Base Sepolia');
  });
});
