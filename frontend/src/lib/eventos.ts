/** Eventos NDJSON que a API de chat devolve (contrato de agent/src/runtime.ts). */
export interface Lancamento {
  id: number;
  status: 'reservado' | 'confirmado' | 'liberado' | 'bloqueado' | 'indeterminado';
  valorUsdc: string;
  recurso: string;
  transacao?: string;
  motivo?: string;
}

export type Evento =
  | { type: 'status'; message: string }
  | {
      type: 'resposta';
      text: string;
      modo?: string;
      cenario?: { checkin?: string; checkout?: string; pessoas?: number };
      teto?: {
        usdc: string;
        origem: string;
        itens: { item: string; usdc: string }[];
        /** Parte do limite paga pelo usuário (Adicionar fundos ou sobra de tarefa anterior). */
        fundosUsdc?: string;
        recebidosUsdc?: string;
        disponivelUsdc?: string;
        limiteMaximoUsdc?: string;
      };
    }
  | { type: 'dados'; compras: { rota: string; dados: unknown }[] }
  | {
      type: 'recibo';
      gastoUsdc: string;
      lancamentos: Lancamento[];
      bloqueiosDeModo: { rota: string; modo: string }[];
    }
  | { type: 'error'; message: string };

const TIPOS = new Set(['status', 'resposta', 'dados', 'recibo', 'error']);

/** Lê o corpo em streaming, linha a linha, e entrega só eventos conhecidos. */
export async function* lerEventos(
  corpo: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
): AsyncGenerator<Evento> {
  const decoder = new TextDecoder();
  let buffer = '';
  const iteravel: AsyncIterable<Uint8Array> =
    Symbol.asyncIterator in corpo ? corpo : streamParaIteravel(corpo);
  for await (const parte of iteravel) {
    buffer += decoder.decode(parte, { stream: true });
    let i: number;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const linha = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      const e = analisar(linha);
      if (e) yield e;
    }
  }
  const resto = analisar(buffer.trim());
  if (resto) yield resto;
}

function analisar(linha: string): Evento | undefined {
  if (!linha) return undefined;
  try {
    const e = JSON.parse(linha) as { type?: unknown };
    return typeof e.type === 'string' && TIPOS.has(e.type) ? (e as Evento) : undefined;
  } catch {
    return undefined;
  }
}

async function* streamParaIteravel(s: ReadableStream<Uint8Array>) {
  const leitor = s.getReader();
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) return;
      yield value;
    }
  } finally {
    leitor.releaseLock();
  }
}

/** Saldo não usado do teto (nunca cobrado). */
export function saldoNaoUsado(tetoUsdc: string, gastoUsdc: string): string {
  const atomico = (v: string) => {
    const [i = '0', f = ''] = v.split('.');
    return BigInt(i) * 1_000_000n + BigInt(f.padEnd(6, '0').slice(0, 6));
  };
  const resto = atomico(tetoUsdc) - atomico(gastoUsdc);
  const v = resto > 0n ? resto : 0n;
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${v / 1_000_000n}.${frac.padEnd(2, '0')}`;
}
