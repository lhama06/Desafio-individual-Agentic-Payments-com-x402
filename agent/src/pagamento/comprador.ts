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

/**
 * Espelho persistente do teto da tarefa (DynamoDB com escrita condicional). Garante o teto entre
 * mensagens e invocações concorrentes: a reserva só vale se couber no que ainda resta na tarefa.
 */
export interface RegistroDeGasto {
  reservar(valor: bigint): Promise<boolean>;
  concluir(
    valor: bigint,
    status: 'confirmado' | 'liberado' | 'indeterminado',
    detalhe: { recurso: string; transacao?: string; motivo?: string },
  ): Promise<void>;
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
  registro?: RegistroDeGasto;
  fetchImpl?: typeof fetch;
}) {
  // Estado da compra em andamento (as compras de um comprador são sequenciais).
  interface Estado {
    reserva?: { id: number; valor: bigint; recurso: string };
    bloqueio?: string;
  }
  let estado: Estado = {};
  // Lido por função: o TypeScript não enxerga a mudança feita pelo hook durante o fetch.
  const lerEstado = (): Estado => estado;

  const client = new x402Client().register(opts.rede, new ExactEvmScheme(opts.signer));
  client.onBeforePaymentCreation(async ({ paymentRequired, selectedRequirements }) => {
    const recurso = paymentRequired.resource.url;
    const decisao = opts.orcamento.reservar(recurso, selectedRequirements);
    if (!decisao.ok) {
      estado.bloqueio = decisao.motivo;
      return { abort: true as const, reason: decisao.motivo };
    }
    const valor = BigInt(selectedRequirements.amount);
    if (opts.registro && !(await opts.registro.reservar(valor))) {
      const motivo = 'teto da tarefa já usado em outra mensagem ou pedido simultâneo';
      opts.orcamento.liberar(decisao.reservaId, motivo);
      estado.bloqueio = motivo;
      return { abort: true as const, reason: motivo };
    }
    estado.reserva = { id: decisao.reservaId, valor, recurso };
    return undefined;
  });

  async function concluir(
    status: 'confirmado' | 'liberado' | 'indeterminado',
    motivoOuTx: string,
  ): Promise<void> {
    const { reserva } = lerEstado();
    if (!reserva) return;
    if (status === 'confirmado') opts.orcamento.confirmar(reserva.id, motivoOuTx);
    else if (status === 'liberado') opts.orcamento.liberar(reserva.id, motivoOuTx);
    else opts.orcamento.marcarIndeterminado(reserva.id, motivoOuTx);
    await opts.registro?.concluir(reserva.valor, status, {
      recurso: reserva.recurso,
      ...(status === 'confirmado' ? { transacao: motivoOuTx } : { motivo: motivoOuTx }),
    });
  }

  const fetchWithPayment = wrapFetchWithPayment(opts.fetchImpl ?? fetch, client);

  return async function comprar(url: string): Promise<ResultadoCompra> {
    estado = {};
    let res: Response;
    try {
      res = await fetchWithPayment(url);
    } catch (err) {
      const { bloqueio } = lerEstado();
      // Assinado e talvez enviado: resultado indeterminado, nunca repetir o pagamento (guia, regra 4).
      await concluir('indeterminado', 'erro de transporte; reconciliar antes de repetir');
      if (bloqueio) return { status: 'bloqueado', motivo: bloqueio };
      return { status: 'falhou', httpStatus: 0, motivo: (err as Error).message };
    }

    const { reserva } = lerEstado();
    if (!reserva) {
      if (res.ok) return { status: 'gratis', dados: await res.json() };
      return { status: 'falhou', httpStatus: res.status, motivo: await motivoDaFalha(res) };
    }
    // x402 v2: o resultado da liquidação vem só em PAYMENT-RESPONSE (sem o X-PAYMENT-RESPONSE da v1).
    const settle = lerLiquidacao(res.headers.get('PAYMENT-RESPONSE'));
    if (res.ok && settle?.success && settle.transaction) {
      await concluir('confirmado', settle.transaction);
      return {
        status: 'pago',
        dados: await res.json(),
        valor: reserva.valor,
        transacao: settle.transaction,
      };
    }
    // Pagamento assinado e enviado sem confirmação: se há transação, liquidação pendente, resposta
    // paga sem comprovante ou erro do servidor (5xx, ex.: timeout), o USDC pode sair da carteira.
    // Fica indeterminado (continua contando no teto) até reconciliar; nunca repetir (guia, regra 4).
    const pendente =
      Boolean(settle?.transaction) ||
      settle?.errorReason === 'settlement_pending' ||
      (res.ok && !settle?.success) ||
      res.status >= 500;
    if (pendente) {
      const tx = settle?.transaction ? ` (tx ${settle.transaction})` : '';
      const motivo = `liquidação sem confirmação${tx}, HTTP ${String(res.status)}; reconciliar antes de repetir`;
      await concluir('indeterminado', motivo);
      return { status: 'falhou', httpStatus: res.status, motivo };
    }
    // Recusado antes de liquidar (verificação ou liquidação recusada sem transação): nada saiu.
    await concluir('liberado', `resposta HTTP ${String(res.status)}`);
    return { status: 'falhou', httpStatus: res.status, motivo: await motivoDaFalha(res) };
  };
}

function lerLiquidacao(
  header: string | null,
): { success: boolean; transaction?: string; errorReason?: string } | undefined {
  if (!header) return undefined;
  try {
    return decodePaymentResponseHeader(header);
  } catch {
    return undefined;
  }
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
