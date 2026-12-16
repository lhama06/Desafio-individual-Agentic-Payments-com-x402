/**
 * Regras da Lambda de chat (atrás do API Gateway com autorizador Cognito), separadas do handler
 * para poderem ser testadas sem AWS. A Lambda só repassa ao AgentCore o que passou por aqui.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Message } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { LIMITE_ABSOLUTO, usdcParaAtomico } from '../pagamento/orcamento.js';

export const MAX_CORPO = 64_000;
export const MAX_RESPOSTA = 350_000;

export const corpoChatSchema = z.object({
  /** Gerado pela interface ao começar uma tarefa; o teto vale para todas as mensagens dela. */
  tarefaId: z.uuid(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(40)
    .refine((m) => m.at(-1)?.role === 'user', { error: 'A última mensagem deve ser do usuário.' }),
  /**
   * Opções avançadas: teto manual escolhido na interface, nunca no texto do chat.
   * "0" desativa as compras pagas (enunciado).
   */
  tetoManualUsdc: z
    .string()
    .regex(/^0(\.\d{1,6})?$/)
    .refine((v) => usdcParaAtomico(v) <= LIMITE_ABSOLUTO, {
      error: 'O teto manual deve ficar entre 0 e 0,50 USDC.',
    })
    .optional(),
});

export type CorpoChat = z.infer<typeof corpoChatSchema>;

interface EventoApi {
  body?: string | null;
  headers?: Record<string, string | undefined> | null;
  isBase64Encoded?: boolean;
  requestContext?: { authorizer?: { claims?: Record<string, unknown> } };
}

/**
 * CORS: devolve a origem do pedido só se ela estiver na lista `FRONTEND_ORIGIN` (separada por
 * vírgula, ex.: CloudFront e a interface local). Fora da lista, devolve a primeira (o navegador bloqueia).
 */
export function origemPermitida(lista: string | undefined, pedida: string | undefined): string {
  const origens = (lista ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return pedida && origens.includes(pedida) ? pedida : (origens[0] ?? '');
}

export function origemDoEvento(event: EventoApi): string | undefined {
  const h = event.headers ?? {};
  return h.origin ?? h.Origin;
}

/** Usuário vem só do `sub` já validado pelo autorizador Cognito do API Gateway. */
export function usuarioDoEvento(event: EventoApi): string | null {
  const sub = event.requestContext?.authorizer?.claims?.sub;
  return typeof sub === 'string' && sub.length > 0 && sub === sub.trim() ? sub : null;
}

export function lerCorpo(event: EventoApi): CorpoChat | null {
  if (event.isBase64Encoded || !event.body || Buffer.byteLength(event.body) > MAX_CORPO)
    return null;
  try {
    const r = corpoChatSchema.safeParse(JSON.parse(event.body));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Corpo enviado ao AgentCore Runtime (contrato de `runtime.ts`). */
export function montarInvocacao(userId: string, corpo: CorpoChat) {
  // O Converse exige papéis alternados começando pelo usuário. Avisos da interface (reserva,
  // cancelamento) chegam como mensagens seguidas do assistente: são juntados numa só.
  const messages: Message[] = [];
  for (const m of corpo.messages) {
    const anterior = messages.at(-1);
    if (!anterior && m.role !== 'user') continue;
    if (anterior?.role === m.role) anterior.content?.push({ text: m.text });
    else messages.push({ role: m.role, content: [{ text: m.text }] });
  }
  return {
    userId,
    tarefaId: corpo.tarefaId,
    messages,
    ...(corpo.tetoManualUsdc !== undefined ? { tetoManualUsdc: corpo.tetoManualUsdc } : {}),
  };
}

/** Cada tarefa ganha uma sessão nova do runtime (o AgentCore exige ao menos 33 caracteres). */
export function sessaoDoRuntime(userId: string, aleatorio: string = randomUUID()): string {
  return createHash('sha256').update(`${userId}:${aleatorio}`).digest('hex');
}

const TIPOS_REPASSADOS = new Set(['status', 'resposta', 'dados', 'recibo']);

/**
 * Lê o NDJSON do runtime e devolve só os eventos que a interface conhece. Erros do runtime viram
 * uma mensagem genérica: detalhes internos não chegam ao navegador.
 */
export async function* eventosDoRuntime(
  partes: AsyncIterable<Uint8Array>,
  limite = MAX_RESPOSTA,
): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  for await (const parte of partes) {
    total += parte.byteLength;
    if (total > limite) throw new Error('Resposta do agente excede o limite.');
    buffer += decoder.decode(parte, { stream: true });
    let i: number;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const linha = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!linha) continue;
      const item = JSON.parse(linha) as Record<string, unknown>;
      if (item.type === 'error') throw new Error('O agente não concluiu a tarefa.');
      if (TIPOS_REPASSADOS.has(String(item.type))) yield item;
    }
  }
}
