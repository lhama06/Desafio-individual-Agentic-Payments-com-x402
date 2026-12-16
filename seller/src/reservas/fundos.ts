/**
 * POST /fundos: o usuário adiciona fundos ao limite de gasto da tarefa pelo botão do recibo.
 *
 * Só um clique autenticado (token Cognito, dono = `sub`) aumenta o limite: nem o modelo nem o
 * texto do chat chegam aqui. Valores fixos (+0,10 ou +0,20 USDC), limite total de 0,50 USDC por
 * tarefa e escrita condicional idempotente (o mesmo `pedidoId` nunca soma duas vezes).
 *
 * Na demonstração o crédito é simulado; na versão comercial seria vendido por PIX ou cartão,
 * enquanto a carteira KMS da empresa continua pagando as APIs em USDC.
 *
 * Os fundos adicionados e não usados passam para a próxima tarefa do usuário assim que ela
 * começa (agent/src/pagamento/registro-tarefas.ts, `transferirFundos`).
 */
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { DepsReserva, Resposta } from './processar.js';

/** Limite absoluto por tarefa (orientação do mentor): 0,50 USDC em unidades atômicas. */
export const LIMITE_MAXIMO = 500_000;

/** Únicos valores aceitos (unidades atômicas de USDC). */
export const VALORES_FUNDOS: Readonly<Record<string, number>> = {
  '0.10': 100_000,
  '0.20': 200_000,
};

export const pedidoFundosSchema = z.object({
  tarefaId: z.uuid(),
  /** Gerado pela interface a cada clique: repetir o mesmo pedido não soma de novo. */
  pedidoId: z.uuid(),
  valorUsdc: z.enum(Object.keys(VALORES_FUNDOS) as ['0.10', '0.20']),
});

export function atomicoParaUsdc(valor: number): string {
  const inteiro = Math.floor(valor / 1_000_000);
  const frac = String(valor % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return `${String(inteiro)}.${frac.padEnd(2, '0')}`;
}

interface ItemFundos {
  teto?: number;
  disponivel?: number;
  fundosExtra?: number;
  fundosIds?: string[];
}

/** O que a interface mostra no recibo depois do clique. */
export function resumoDosFundos(item: ItemFundos) {
  const teto = item.teto ?? 0;
  return {
    tetoUsdc: atomicoParaUsdc(teto),
    disponivelUsdc: atomicoParaUsdc(item.disponivel ?? 0),
    fundosAdicionadosUsdc: atomicoParaUsdc(item.fundosExtra ?? 0),
    limiteMaximoUsdc: atomicoParaUsdc(LIMITE_MAXIMO),
    podeAdicionarUsdc: atomicoParaUsdc(Math.max(0, LIMITE_MAXIMO - teto)),
  };
}

function condicaoFalhou(e: unknown): boolean {
  return (e as { name?: string }).name === 'ConditionalCheckFailedException';
}

export async function processarFundos(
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
  const parsed = pedidoFundosSchema.safeParse(json);
  if (!parsed.success) return { status: 400, corpo: { erro: 'pedido_invalido' } };
  const { tarefaId, pedidoId, valorUsdc } = parsed.data;
  const valor = VALORES_FUNDOS[valorUsdc] ?? 0;
  const chave = { userId, tarefaId };
  try {
    const r = (await deps.doc.send(
      new UpdateCommand({
        TableName: deps.tabela,
        Key: chave,
        UpdateExpression:
          'SET teto = teto + :v, disponivel = disponivel + :v, ' +
          'fundosExtra = if_not_exists(fundosExtra, :zero) + :v, ' +
          'fundosAdicionados = if_not_exists(fundosAdicionados, :zero) + :v, ' +
          'fundosIds = list_append(if_not_exists(fundosIds, :vazio), :ids), ' +
          'lancamentos = list_append(if_not_exists(lancamentos, :vazio), :l)',
        ConditionExpression:
          'attribute_exists(userId) AND teto <= :maxAntes AND ' +
          '(attribute_not_exists(fundosIds) OR NOT contains(fundosIds, :id))',
        ExpressionAttributeValues: {
          ':v': valor,
          ':zero': 0,
          ':vazio': [],
          ':ids': [pedidoId],
          ':id': pedidoId,
          ':maxAntes': LIMITE_MAXIMO - valor,
          ':l': [
            {
              status: 'fundos_adicionados',
              valor,
              pedidoId,
              em: deps.agora().toISOString(),
            },
          ],
        },
        ReturnValues: 'ALL_NEW',
      }),
    )) as unknown as { Attributes?: ItemFundos };
    console.info('fundos adicionados', { tarefaId, valorUsdc });
    return {
      status: 200,
      corpo: { adicionadoUsdc: valorUsdc, ...resumoDosFundos(r.Attributes ?? {}) },
    };
  } catch (e) {
    if (!condicaoFalhou(e)) throw e;
  }
  // A condição falhou: tarefa inexistente, clique repetido ou limite máximo.
  const lido = (await deps.doc.send(
    new GetCommand({ TableName: deps.tabela, Key: chave, ConsistentRead: true }),
  )) as unknown as { Item?: ItemFundos };
  if (!lido.Item) return { status: 404, corpo: { erro: 'tarefa_nao_encontrada' } };
  if (lido.Item.fundosIds?.includes(pedidoId)) {
    return {
      status: 200,
      corpo: { adicionadoUsdc: valorUsdc, repetido: true, ...resumoDosFundos(lido.Item) },
    };
  }
  return { status: 409, corpo: { erro: 'limite_maximo', ...resumoDosFundos(lido.Item) } };
}
