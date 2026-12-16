/**
 * Fluxo do POST /reservas: lê a tarefa do usuário no DynamoDB, avalia o pedido e grava a reserva
 * simulada com escrita condicional (o mesmo reservaId nunca é gravado duas vezes).
 */
import { type DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import {
  avaliarReserva,
  calcularCancelamento,
  datasRepetidas,
  type OfertaReservavel,
  pedidoReservaSchema,
  type ReservaGravada,
} from './reserva.js';

export interface DepsReserva {
  doc: Pick<DynamoDBDocumentClient, 'send'>;
  tabela: string;
  agora: () => Date;
}

export interface Resposta {
  status: number;
  corpo: Record<string, unknown>;
}

function condicaoFalhou(e: unknown): boolean {
  return (e as { name?: string }).name === 'ConditionalCheckFailedException';
}

/** Datas e grupo do pedido atual da tarefa (o agente atualiza a cada mudança de ideia). */
export interface CenarioDoPedido {
  checkin?: string;
  checkout?: string;
  pessoas?: number;
}

/**
 * Itens cujas datas ou nº de hóspedes não batem com o pedido atual. Campos ausentes no pedido
 * não restringem (ex.: pedido sem datas fechadas).
 */
export function foraDoCenario(
  itens: readonly { id: string; checkin: string; checkout: string; hospedes: number }[],
  cenario: CenarioDoPedido | undefined,
): { id: string; checkin: string; checkout: string; hospedes: number }[] {
  if (!cenario) return [];
  return itens.filter(
    (i) =>
      (cenario.checkin !== undefined && i.checkin !== cenario.checkin) ||
      (cenario.checkout !== undefined && i.checkout !== cenario.checkout) ||
      (cenario.pessoas !== undefined && i.hospedes !== cenario.pessoas),
  );
}

export async function processarReserva(
  deps: DepsReserva,
  userId: string | undefined,
  corpoBruto: string | null | undefined,
): Promise<Resposta> {
  if (!userId) return { status: 401, corpo: { erro: 'nao_autenticado' } };
  let json: unknown;
  try {
    json = JSON.parse(corpoBruto ?? '');
  } catch {
    return { status: 400, corpo: { erro: 'json_invalido' } };
  }
  const parsed = pedidoReservaSchema.safeParse(json);
  if (!parsed.success) {
    return { status: 400, corpo: { erro: 'pedido_invalido', detalhes: parsed.error.issues } };
  }
  const pedido = parsed.data;
  const chave = { userId, tarefaId: pedido.tarefaId };
  const lido = (await deps.doc.send(
    new GetCommand({ TableName: deps.tabela, Key: chave, ConsistentRead: true }),
  )) as unknown as {
    Item?: {
      pedido?: CenarioDoPedido;
      ofertas?: OfertaReservavel[];
      reservaItens?: Set<string>;
      reservas?: ReservaGravada[];
    };
  };
  if (!lido.Item) return { status: 404, corpo: { erro: 'tarefa_nao_encontrada' } };

  // Ficha de um cenário anterior (o usuário mudou datas ou nº de pessoas depois): não reserva.
  const antigos = foraDoCenario(pedido.itens, lido.Item.pedido);
  if (antigos.length) {
    return { status: 409, corpo: { erro: 'cenario_desatualizado', detalhes: antigos } };
  }

  // A mesma opção (hospedagem, datas) só pode ser reservada uma vez por tarefa.
  const chavesItens = pedido.itens.map((i) => `${i.tipo}#${i.id}#${i.checkin}#${i.checkout}`);
  if (chavesItens.some((k) => lido.Item?.reservaItens?.has(k))) {
    return { status: 409, corpo: { erro: 'item_ja_reservado' } };
  }

  // Outra reserva ativa nas mesmas datas: avisa e pede confirmação (o grupo pode precisar de 2 unidades).
  const repetidas = datasRepetidas(pedido, lido.Item.reservas ?? []);
  if (repetidas.length && !pedido.confirmarDatasRepetidas) {
    return { status: 409, corpo: { erro: 'datas_ja_reservadas', detalhes: repetidas } };
  }

  const agora = deps.agora();
  const avaliacao = avaliarReserva(pedido, lido.Item.ofertas ?? [], agora);
  if (!avaliacao.ok) {
    return {
      status: avaliacao.status,
      corpo: { erro: avaliacao.erro, detalhes: avaliacao.detalhes },
    };
  }
  const reserva = {
    reservaId: pedido.reservaId,
    codigo: `SIM-${pedido.reservaId.slice(0, 8).toUpperCase()}`,
    simulada: true,
    escopo: pedido.escopo,
    itens: avaliacao.itens,
    totalBrl: avaliacao.totalBrl,
    confirmadaEm: agora.toISOString(),
    por: userId,
  };
  try {
    await deps.doc.send(
      new UpdateCommand({
        TableName: deps.tabela,
        Key: chave,
        UpdateExpression:
          'SET reservas = list_append(if_not_exists(reservas, :vazio), :r) ADD reservaIds :ids, reservaItens :itens',
        ConditionExpression: [
          'attribute_exists(userId) AND NOT contains(reservaIds, :rid)',
          ...chavesItens.map((_, i) => `NOT contains(reservaItens, :i${String(i)})`),
        ].join(' AND '),
        ExpressionAttributeValues: {
          ':vazio': [],
          ':r': [reserva],
          ':ids': new Set([pedido.reservaId]),
          ':rid': pedido.reservaId,
          ':itens': new Set(chavesItens),
          ...Object.fromEntries(chavesItens.map((k, i) => [`:i${String(i)}`, k])),
        },
      }),
    );
  } catch (e) {
    if (condicaoFalhou(e)) return { status: 409, corpo: { erro: 'reserva_ja_registrada' } };
    throw e;
  }
  console.info('reserva simulada', { tarefaId: pedido.tarefaId, codigo: reserva.codigo });
  return { status: 201, corpo: { reserva } };
}

const pedidoCancelamentoSchema = z.object({
  tarefaId: z.uuid(),
  codigo: z.string().regex(/^SIM-[0-9A-F]{8}$/),
});

/**
 * Cancelamento (POST /reservas/cancelar). Só o dono: a tarefa é lida pela chave userId (do token).
 * Calcula multa e reembolso pela política gravada na reserva e libera as datas para nova reserva.
 * Repetir o pedido devolve o mesmo cancelamento (idempotente).
 */
export async function processarCancelamento(
  deps: DepsReserva,
  userId: string | undefined,
  corpoBruto: string | null | undefined,
): Promise<Resposta> {
  if (!userId) return { status: 401, corpo: { erro: 'nao_autenticado' } };
  let json: unknown;
  try {
    json = JSON.parse(corpoBruto ?? '');
  } catch {
    return { status: 400, corpo: { erro: 'json_invalido' } };
  }
  const parsed = pedidoCancelamentoSchema.safeParse(json);
  if (!parsed.success) return { status: 400, corpo: { erro: 'pedido_invalido' } };
  const { tarefaId, codigo } = parsed.data;
  const chave = { userId, tarefaId };
  const lido = (await deps.doc.send(
    new GetCommand({ TableName: deps.tabela, Key: chave, ConsistentRead: true }),
  )) as unknown as { Item?: { reservas?: ReservaGravada[] } };
  const reservas = lido.Item?.reservas ?? [];
  const indice = reservas.findIndex((r) => r.codigo === codigo);
  const reserva = reservas[indice];
  if (!reserva) return { status: 404, corpo: { erro: 'reserva_nao_encontrada' } };
  if (reserva.cancelamento) {
    return { status: 200, corpo: { codigo, cancelamento: reserva.cancelamento, repetido: true } };
  }
  const calculo = calcularCancelamento(reserva, deps.agora());
  if (!calculo.ok) return { status: 409, corpo: { erro: calculo.erro } };
  const itens = reserva.itens.map((i) => `${i.tipo}#${i.id}#${i.checkin}#${i.checkout}`);
  const caminho = `reservas[${String(indice)}]`;
  try {
    await deps.doc.send(
      new UpdateCommand({
        TableName: deps.tabela,
        Key: chave,
        UpdateExpression: `SET ${caminho}.cancelamento = :c DELETE reservaItens :itens`,
        ConditionExpression: `${caminho}.codigo = :cod AND attribute_not_exists(${caminho}.cancelamento)`,
        ExpressionAttributeValues: {
          ':c': calculo.cancelamento,
          ':cod': codigo,
          ':itens': new Set(itens),
        },
      }),
    );
  } catch (e) {
    if (condicaoFalhou(e)) return { status: 409, corpo: { erro: 'cancelamento_concorrente' } };
    throw e;
  }
  console.info('reserva cancelada', { tarefaId, codigo });
  return { status: 200, corpo: { codigo, cancelamento: calculo.cancelamento } };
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
