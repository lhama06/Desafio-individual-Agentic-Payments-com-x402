import type { FacilitatorClient } from '@x402/core/server';
import { createApp } from '../src/app.js';

export const PAY_TO = '0x1111111111111111111111111111111111111111';
export const NETWORK = 'eip155:84532';
/** USDC na Base Sepolia. */
export const USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
/** 11/12/2026 13:00 em Brasília (16:00 UTC). */
export const AGORA = new Date('2026-12-11T16:00:00Z');

/** Facilitador falso: aceita qualquer pagamento e registra as liquidações. Sem rede. */
export function fakeFacilitator(opts: { valid?: boolean; settleError?: string } = {}) {
  const settled: unknown[] = [];
  const client: FacilitatorClient = {
    getSupported: () =>
      Promise.resolve({
        kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK }],
        extensions: [],
        signers: {},
      }),
    verify: () =>
      Promise.resolve(
        opts.valid === false
          ? { isValid: false, invalidReason: 'invalid_signature' }
          : { isValid: true, payer: '0x2222222222222222222222222222222222222222' },
      ),
    settle: (payload) => {
      settled.push(payload);
      if (opts.settleError) {
        return Promise.resolve({
          success: false,
          errorReason: opts.settleError,
          transaction: '',
          network: NETWORK,
        });
      }
      return Promise.resolve({
        success: true,
        transaction: '0xabc123',
        network: NETWORK,
        payer: '0x2222222222222222222222222222222222222222',
      });
    },
  };
  return { client, settled };
}

export function testApp(facilitator = fakeFacilitator()) {
  return {
    app: createApp({
      payTo: PAY_TO,
      network: NETWORK,
      facilitator: facilitator.client,
      now: () => AGORA,
    }),
    facilitator,
  };
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- conveniência de teste
export function decodeHeader<T>(value: string | undefined): T {
  if (!value) throw new Error('header ausente');
  return JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as T;
}

export function encodeHeader(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}
