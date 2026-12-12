import { ExactEvmScheme } from '@x402/evm/exact/client';
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch';
import type { Orcamento } from './orcamento.js';

export interface Signer {
  readonly address: `0x${string}`;
  signTypedData(message: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
}

export type ResultadoCompra =
  | { status: 'pago'; dados: unknown; valor: bigint; transacao: string }
  | { status: 'gratis'; dados: unknown }
  | { status: 'bloqueado'; motivo: string }
  | { status: 'falhou'; httpStatus: number; motivo: string };

/**
 * Cliente x402 do buyer. Toda compra passa pelo Orcamento antes da assinatura:
 * se a validação falhar, o pagamento nem chega a ser assinado.
 */
export function criarComprador(opts: {
  signer: Signer;
  rede: `${string}:${string}`;
  orcamento: Orcamento;
  fetchImpl?: typeof fetch;
}) {
  // Estado da compra em andamento (as compras de um comprador são sequenciais).
  interface Estado {
    reserva?: { id: number; valor: bigint };
    bloqueio?: string;
  }
  let estado: Estado = {};
  // Lido por função: o TypeScript não enxerga a mudança feita pelo hook durante o fetch.
  const lerEstado = (): Estado => estado;

  const client = new x402Client().register(opts.rede, new ExactEvmScheme(opts.signer));
  client.onBeforePaymentCreation(({ paymentRequired, selectedRequirements }) => {
    const decisao = opts.orcamento.reservar(paymentRequired.resource.url, selectedRequirements);
    if (!decisao.ok) {
      estado.bloqueio = decisao.motivo;
      return Promise.resolve({ abort: true as const, reason: decisao.motivo });
    }
    estado.reserva = { id: decisao.reservaId, valor: BigInt(selectedRequirements.amount) };
    return Promise.resolve();
  });

  const fetchWithPayment = wrapFetchWithPayment(opts.fetchImpl ?? fetch, client);

  return async function comprar(url: string): Promise<ResultadoCompra> {
    estado = {};
    let res: Response;
    try {
      res = await fetchWithPayment(url);
    } catch (err) {
      const { reserva, bloqueio } = lerEstado();
      if (reserva) opts.orcamento.liberar(reserva.id, 'erro de transporte');
      if (bloqueio) return { status: 'bloqueado', motivo: bloqueio };
      return { status: 'falhou', httpStatus: 0, motivo: (err as Error).message };
    }

    const { reserva } = lerEstado();
    const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
    if (res.ok && reserva && header) {
      const settle = decodePaymentResponseHeader(header);
      if (settle.success) {
        opts.orcamento.confirmar(reserva.id, settle.transaction);
        return {
          status: 'pago',
          dados: await res.json(),
          valor: reserva.valor,
          transacao: settle.transaction,
        };
      }
    }
    if (reserva) opts.orcamento.liberar(reserva.id, `resposta HTTP ${res.status}`);
    if (res.ok) return { status: 'gratis', dados: await res.json() };
    return { status: 'falhou', httpStatus: res.status, motivo: await motivoDaFalha(res) };
  };
}

/**
 * O x402 manda o motivo da recusa nos cabeçalhos e deixa o corpo vazio:
 * PAYMENT-RESPONSE quando a liquidação falha, PAYMENT-REQUIRED quando a verificação falha.
 */
export async function motivoDaFalha(res: Response): Promise<string> {
  const ler = (nome: string): Record<string, unknown> | undefined => {
    const valor = res.headers.get(nome);
    if (!valor) return undefined;
    try {
      return JSON.parse(Buffer.from(valor, 'base64').toString('utf8')) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const texto = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const liquidacao = ler('PAYMENT-RESPONSE');
  const motivo = texto(liquidacao?.errorReason);
  if (motivo) {
    const detalhe = texto(liquidacao?.errorMessage);
    return `liquidação recusada: ${motivo}${detalhe ? ` (${detalhe})` : ''}`;
  }
  const verificacao = texto(ler('PAYMENT-REQUIRED')?.error);
  if (verificacao) return `pagamento recusado: ${verificacao}`;
  const corpo = (await res.text()).trim();
  return corpo && corpo !== '{}' ? corpo : 'recusado sem motivo informado';
}
