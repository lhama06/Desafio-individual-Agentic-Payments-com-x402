/**
 * Fluxo do POST /reservas: lê a tarefa do usuário no DynamoDB, avalia o pedido e grava a reserva
 * simulada com escrita condicional (o mesmo reservaId nunca é gravado duas vezes).
 */
import { type DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { avaliarReserva, type OfertaReservavel, pedidoReservaSchema } from './reserva.js';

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
  )) as unknown as { Item?: { ofertas?: OfertaReservavel[]; reservaItens?: Set<string> } };
  if (!lido.Item) return { status: 404, corpo: { erro: 'tarefa_nao_encontrada' } };

  // A mesma opção (hospedagem, datas) só pode ser reservada uma vez por tarefa.
  const chavesItens = pedido.itens.map((i) => `${i.tipo}#${i.id}#${i.checkin}#${i.checkout}`);
  if (chavesItens.some((k) => lido.Item?.reservaItens?.has(k))) {
    return { status: 409, corpo: { erro: 'item_ja_reservado' } };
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
