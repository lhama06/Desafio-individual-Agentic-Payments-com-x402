/**
 * Diagnóstico da carteira na Base Sepolia. Só leitura: não envia transação nenhuma.
 * Confere saldo, nome/versão e DOMAIN_SEPARATOR do USDC contra o domínio que assinamos, e simula
 * (eth_call) um transferWithAuthorization da carteira para ela mesma, para obter o motivo do revert.
 *
 * Uso: KMS_KEY_ID=alias/... AWS_REGION=us-east-1 npm run diagnostico
 */
import { randomBytes } from 'node:crypto';
import { KMSClient } from '@aws-sdk/client-kms';
import { createPublicClient, formatUnits, hashDomain, http, parseSignature, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import { createKmsSigner } from '../src/wallet/kms-signer.js';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as const;
const abi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'a', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'name',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    type: 'function',
    name: 'version',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    type: 'function',
    name: 'DOMAIN_SEPARATOR',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'isBlacklisted',
    stateMutability: 'view',
    inputs: [{ name: 'a', type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function',
    name: 'authorizationState',
    stateMutability: 'view',
    inputs: [
      { name: 'a', type: 'address' },
      { name: 'n', type: 'bytes32' },
    ],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function',
    name: 'transferWithAuthorization',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'v', type: 'uint8' },
      { name: 'r', type: 'bytes32' },
      { name: 's', type: 'bytes32' },
    ],
    outputs: [],
  },
] as const;

const keyId = process.env.KMS_KEY_ID;
if (!keyId) {
  console.error('Defina KMS_KEY_ID.');
  process.exit(1);
}
const rpc = process.env.BASE_SEPOLIA_RPC ?? 'https://sepolia.base.org';
const client = createPublicClient({ chain: baseSepolia, transport: http(rpc) });
const signer = await createKmsSigner(new KMSClient({}), keyId);
const eu = signer.address;
const ler = <T>(functionName: string, args: unknown[] = []) =>
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- leitura genérica
  client.readContract({ address: USDC, abi, functionName, args } as never) as Promise<T>;

const [saldo, eth, nome, versao, separador, bloqueada, bloco] = await Promise.all([
  ler<bigint>('balanceOf', [eu]),
  client.getBalance({ address: eu }),
  ler<string>('name'),
  ler<string>('version'),
  ler<Hex>('DOMAIN_SEPARATOR'),
  ler<boolean>('isBlacklisted', [eu]).catch(() => 'n/d'),
  client.getBlock(),
]);
const dominio = {
  name: 'USDC',
  version: '2',
  chainId: BigInt(baseSepolia.id),
  verifyingContract: USDC,
};
const esperado = hashDomain({
  domain: dominio,
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
  },
});
const relogio = Math.floor(Date.now() / 1000);

console.log(`Carteira: ${eu}`);
console.log(
  `USDC: ${formatUnits(saldo, 6)} · ETH: ${formatUnits(eth, 18)} · bloqueada: ${String(bloqueada)}`,
);
console.log(`Token: name="${nome}" version="${versao}"`);
console.log(`DOMAIN_SEPARATOR confere: ${separador.toLowerCase() === esperado.toLowerCase()}`);
console.log(`Relógio do PC - bloco: ${relogio - Number(bloco.timestamp)} s`);

// Autorização de teste para a própria carteira (nunca é enviada; só simulada).
const nonce: Hex = `0x${randomBytes(32).toString('hex')}`;
const mensagem = {
  from: eu,
  to: eu,
  value: 10000n,
  validAfter: 0n,
  validBefore: BigInt(relogio + 300),
  nonce,
};
const assinatura = await signer.signTypedData({
  domain: dominio,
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
  message: mensagem,
});
const { v, r, s } = parseSignature(assinatura);
console.log(`Nonce já usado: ${String(await ler<boolean>('authorizationState', [eu, nonce]))}`);
try {
  await client.simulateContract({
    address: USDC,
    abi,
    functionName: 'transferWithAuthorization',
    args: [eu, eu, 10000n, 0n, mensagem.validBefore, nonce, Number(v), r, s],
    account: '0x000000000000000000000000000000000000dEaD',
  });
  console.log('Simulação: OK (o contrato aceita a assinatura e o saldo).');
} catch (e) {
  const err = e as { shortMessage?: string; message: string };
  console.log(`Simulação: REVERT -> ${err.shortMessage ?? err.message}`);
}
