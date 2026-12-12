import { KMSClient } from '@aws-sdk/client-kms';
import { HTTPFacilitatorClient, type FacilitatorClient } from '@x402/core/server';
import type { Config } from '../config.js';
import { criarContaKms } from './conta-kms.js';
import { criarFacilitadorLocal } from './local.js';

/**
 * Escolhe o facilitador pela configuração: próprio (com carteira de gas na KMS) quando
 * FACILITATOR_KMS_KEY_ID existe; senão o facilitador HTTP de FACILITATOR_URL.
 */
export async function criarFacilitador(
  config: Config,
  kms: Pick<KMSClient, 'send'> = new KMSClient({}),
): Promise<{ cliente: FacilitatorClient; descricao: string }> {
  if (!config.FACILITATOR_KMS_KEY_ID) {
    return {
      cliente: new HTTPFacilitatorClient({ url: config.FACILITATOR_URL }),
      descricao: config.FACILITATOR_URL,
    };
  }
  const conta = await criarContaKms(kms as KMSClient, config.FACILITATOR_KMS_KEY_ID);
  return {
    cliente: criarFacilitadorLocal({
      conta,
      rede: config.X402_NETWORK as `${string}:${string}`,
      ...(config.BASE_SEPOLIA_RPC ? { rpcUrl: config.BASE_SEPOLIA_RPC } : {}),
    }),
    descricao: `próprio (gas pago por ${conta.address})`,
  };
}
