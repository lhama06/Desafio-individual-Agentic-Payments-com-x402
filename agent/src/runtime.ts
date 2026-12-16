/**
 * Servidor do agente no Bedrock AgentCore Runtime (mesmo contrato do projeto de referência):
 *   GET  /ping         → {"status":"Healthy"}
 *   POST /invocations  → NDJSON: status, resposta, recibo ou erro
 *
 * O corpo vem da Lambda de chat (backend), nunca direto do navegador:
 *   { userId, messages, tetoManualUsdc? }
 * userId é o `sub` do token Cognito validado pela API; tetoManualUsdc vem das Opções avançadas
 * salvas no backend. O modelo não consegue alterar nenhum dos dois.
 */
import http from 'node:http';
import type { Message } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { executarTarefa, type TarefaDeps } from './agente/tarefa.js';
import { atomicoParaUsdc, LIMITE_ABSOLUTO, usdcParaAtomico } from './pagamento/orcamento.js';

const MAX_BODY = 350_000;

export const invocacaoSchema = z.object({
  userId: z.string().trim().min(1),
  /** Identifica a tarefa (conversa): o teto e o saldo valem para todas as mensagens dela. */
  tarefaId: z.uuid().optional(),
  messages: z.array(z.custom<Message>((m) => typeof m === 'object' && m !== null)).min(1),
  tetoManualUsdc: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .optional(),
});

export type Evento =
  | { type: 'status'; message: string }
  | {
      type: 'resposta';
      text: string;
      modo?: string;
      /** Datas e grupo do pedido atual: a interface desativa Reservar em fichas de outro cenário. */
      cenario?: { checkin?: string; checkout?: string; pessoas?: number };
      teto?: {
        usdc: string;
        origem: string;
        itens: { item: string; usdc: string }[];
        /** Parte do teto paga pelo usuário (botão Adicionar fundos ou sobra de tarefa anterior). */
        fundosUsdc?: string;
        /** Quanto dessa parte veio de tarefas anteriores. */
        recebidosUsdc?: string;
        disponivelUsdc?: string;
        /** Máximo por tarefa (0,50 USDC), mostrado no recibo ao lado do botão. */
        limiteMaximoUsdc: string;
      };
    }
  | {
      type: 'recibo';
      gastoUsdc: string;
      lancamentos: {
        id: number;
        status: string;
        valorUsdc: string;
        recurso: string;
        transacao?: string;
        motivo?: string;
      }[];
      bloqueiosDeModo: { rota: string; modo: string }[];
    }
  | { type: 'dados'; compras: { rota: string; dados: unknown }[] }
  | { type: 'error'; code: string; message: string };

/** Dependências fixas do runtime (Bedrock, KMS, seller) sem o teto, que vem por invocação. */
export type RuntimeDeps = Omit<TarefaDeps, 'tetoManual' | 'tarefa'>;

export async function processarInvocacao(
  body: unknown,
  deps: RuntimeDeps,
  emit: (e: Evento) => void,
): Promise<void> {
  const input = invocacaoSchema.parse(body);
  emit({ type: 'status', message: 'Preparando resposta…' });
  const r = await executarTarefa(input.messages, {
    ...deps,
    ...(input.tetoManualUsdc !== undefined
      ? { tetoManual: usdcParaAtomico(input.tetoManualUsdc) }
      : {}),
    ...(input.tarefaId ? { tarefa: { userId: input.userId, tarefaId: input.tarefaId } } : {}),
  });
  emit({
    type: 'resposta',
    text: r.resposta,
    ...(r.pedido
      ? {
          modo: r.pedido.modo,
          cenario: {
            ...(r.pedido.checkin ? { checkin: r.pedido.checkin } : {}),
            ...(r.pedido.checkout ? { checkout: r.pedido.checkout } : {}),
            ...(r.pedido.pessoas ? { pessoas: r.pedido.pessoas } : {}),
          },
        }
      : {}),
    ...(r.teto
      ? {
          teto: {
            usdc: atomicoParaUsdc(r.teto.teto),
            origem: r.teto.origem,
            itens: r.teto.itens.map((i) => ({ item: i.item, usdc: atomicoParaUsdc(i.valor) })),
            ...(r.fundos
              ? {
                  fundosUsdc: atomicoParaUsdc(r.fundos.extra),
                  recebidosUsdc: atomicoParaUsdc(r.fundos.recebidos),
                }
              : {}),
            ...(r.disponivel !== undefined
              ? { disponivelUsdc: atomicoParaUsdc(r.disponivel) }
              : {}),
            limiteMaximoUsdc: atomicoParaUsdc(LIMITE_ABSOLUTO),
          },
        }
      : {}),
  });
  if (r.compras.length) emit({ type: 'dados', compras: r.compras });
  emit({
    type: 'recibo',
    gastoUsdc: atomicoParaUsdc(r.gasto),
    lancamentos: r.extrato.map((l) => ({
      id: l.id,
      status: l.status,
      valorUsdc: atomicoParaUsdc(l.valor),
      recurso: l.recurso,
      ...(l.transacao ? { transacao: l.transacao } : {}),
      ...(l.motivo ? { motivo: l.motivo } : {}),
    })),
    bloqueiosDeModo: r.bloqueiosDeModo,
  });
}

export function criarServidor(deps: () => Promise<RuntimeDeps>): http.Server {
  return http.createServer((req, res) => {
    void (async () => {
      if (req.method === 'GET' && req.url === '/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"Healthy"}');
        return;
      }
      if (req.method !== 'POST' || req.url !== '/invocations') {
        res.writeHead(404).end();
        return;
      }
      const write = (e: Evento) => res.write(`${JSON.stringify(e)}\n`);
      try {
        let raw = '';
        for await (const chunk of req as AsyncIterable<Buffer>) {
          raw += chunk.toString('utf8');
          if (Buffer.byteLength(raw) > MAX_BODY) throw new Error('Histórico excede o limite.');
        }
        const body: unknown = JSON.parse(raw);
        invocacaoSchema.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        await processarInvocacao(body, await deps(), write);
      } catch (error) {
        const e = error as { name?: string };
        console.error('Falha no runtime', { errorType: e.name });
        if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/x-ndjson' });
        write({
          type: 'error',
          code: 'AGENT_ERROR',
          message: 'Não foi possível concluir. Consulte o recibo antes de repetir o pedido.',
        });
      } finally {
        res.end();
      }
    })();
  });
}
