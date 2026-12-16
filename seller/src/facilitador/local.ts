/**
 * Facilitador próprio: o seller verifica e liquida o pagamento x402 na Base Sepolia, sem depender
 * de facilitador público (em 12/12/2026 o x402.org e o PayAI falhavam ao enviar a transação).
 * O gas é pago por uma carteira na KMS (veja conta-kms.ts).
 */
import { x402Facilitator } from '@x402/core/facilitator';
import type { FacilitatorClient } from '@x402/core/server';
import { toFacilitatorEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/facilitator';
import { createWalletClient, http, publicActions, type LocalAccount } from 'viem';
import { baseSepolia } from 'viem/chains';

export const RPC_PADRAO = 'https://sepolia.base.org';

export function criarFacilitadorLocal(opts: {
  conta: LocalAccount;
  rede: `${string}:${string}`;
  rpcUrl?: string;
}): FacilitatorClient {
  if (opts.rede !== `eip155:${baseSepolia.id}`) {
    throw new Error('O facilitador próprio só liquida na Base Sepolia (eip155:84532).');
  }
  const cliente = createWalletClient({
    account: opts.conta,
    chain: baseSepolia,
    transport: http(opts.rpcUrl ?? RPC_PADRAO),
  }).extend(publicActions);
  // Abaixo do timeout da Lambda (20 s) para devolver "pendente" em vez de ser interrompido.
  // Os tipos do viem e do x402 divergem só em `exactOptionalPropertyTypes` (logs opcionais).
  const signer = toFacilitatorEvmSigner(
    { ...cliente, address: opts.conta.address } as unknown as Parameters<
      typeof toFacilitatorEvmSigner
    >[0],
    { confirmationTimeoutMs: 15_000 },
  );
  const facilitador = new x402Facilitator().register(opts.rede, new ExactEvmScheme(signer));
  return {
    verify: (payload, requisitos) => facilitador.verify(payload, requisitos),
    settle: (payload, requisitos) => facilitador.settle(payload, requisitos),
    getSupported: () => Promise.resolve(facilitador.getSupported()),
  } as FacilitatorClient;
}
