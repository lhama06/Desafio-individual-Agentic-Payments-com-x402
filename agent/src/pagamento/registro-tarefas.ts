/**
 * Registro persistente do teto por tarefa. O teto é fixado na primeira mensagem da tarefa e o saldo
 * atravessa mensagens e invocações: cada reserva é uma escrita condicional (`disponivel >= valor`),
 * então duas compras simultâneas nunca passam do teto. Como o DynamoDB não faz contas em
 * condições, o item guarda o saldo `disponivel` diretamente.
 *
 * Valores em unidades atômicas de USDC, gravados como número inteiro.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { OfertaReservavel } from '../agente/ofertas-reserva.js';
import type { CalculoTeto, Pedido } from '../agente/pedido.js';
import type { RegistroDeGasto } from './comprador.js';

export interface ChaveTarefa {
  userId: string;
  tarefaId: string;
}

/** Consulta paga já comprada nesta tarefa: reaproveitada de graça se pedida de novo. */
export interface ConsultaComprada {
  chave: string;
  rota: string;
  dados: unknown;
}

/** Reserva simulada gravada pelo POST /reservas (resumo para o agente responder sobre ela). */
export interface ReservaDaTarefa {
  codigo: string;
  totalBrl: number;
  itens: { nome: string; checkin: string; checkout: string; hospedes: number }[];
  cancelamento?: { multaBrl: number; reembolsoBrl: number; canceladaEm: string };
}

export interface EstadoTarefa {
  pedido: Pedido;
  teto: CalculoTeto;
  /** Quanto ainda pode ser reservado nesta tarefa. */
  disponivel: bigint;
  consultas?: ConsultaComprada[];
  reservas?: ReservaDaTarefa[];
}

/** Acima disso a consulta não é guardada (o item do DynamoDB tem limite de 400 KB). */
const MAX_CONSULTA_BYTES = 60_000;

export interface RegistroTarefas {
  ler(chave: ChaveTarefa): Promise<EstadoTarefa | undefined>;
  /** Fixa pedido e teto se a tarefa ainda não existe; senão devolve o que já estava gravado. */
  fixar(chave: ChaveTarefa, pedido: Pedido, teto: CalculoTeto): Promise<EstadoTarefa>;
  gasto(chave: ChaveTarefa): RegistroDeGasto;
  /** Guarda o que o agente comprou e pode ser reservado pelo botão da interface. */
  registrarOfertas(chave: ChaveTarefa, ofertas: OfertaReservavel[]): Promise<void>;
  /** Guarda o dado comprado para não pagar de novo pela mesma consulta na tarefa. */
  guardarConsulta(chave: ChaveTarefa, consulta: ConsultaComprada): Promise<void>;
  /** Atualiza o pedido (pessoas, datas, requisitos...). O teto não muda. */
  atualizarPedido(chave: ChaveTarefa, pedido: Pedido): Promise<void>;
}

/** Tarefas expiram em 30 dias (TTL), depois de servirem de recibo. */
const VALIDADE_S = 30 * 24 * 3600;

interface Item {
  pedido: Pedido;
  teto: number;
  tetoOrigem: CalculoTeto['origem'];
  tetoItens: { item: string; valor: number }[];
  disponivel: number;
  consultas?: { chave: string; rota: string; dados: string }[];
  reservas?: ReservaDaTarefa[];
}

function paraEstado(item: Item): EstadoTarefa {
  return {
    consultas: (item.consultas ?? []).flatMap((c) => {
      try {
        return [{ chave: c.chave, rota: c.rota, dados: JSON.parse(c.dados) as unknown }];
      } catch {
        return [];
      }
    }),
    reservas: item.reservas ?? [],
    pedido: item.pedido,
    teto: {
      teto: BigInt(item.teto),
      origem: item.tetoOrigem,
      itens: item.tetoItens.map((i) => ({ item: i.item, valor: BigInt(i.valor) })),
    },
    disponivel: BigInt(item.disponivel),
  };
}

function condicaoFalhou(e: unknown): boolean {
  return (e as { name?: string }).name === 'ConditionalCheckFailedException';
}

export function criarRegistroDynamo(
  tabela: string,
  doc: Pick<DynamoDBDocumentClient, 'send'> = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  agora: () => Date = () => new Date(),
): RegistroTarefas {
  const ler = async (chave: ChaveTarefa) => {
    const r = (await doc.send(
      new GetCommand({ TableName: tabela, Key: chave, ConsistentRead: true }),
    )) as unknown as { Item?: Item };
    return r.Item ? paraEstado(r.Item) : undefined;
  };

  return {
    ler,
    async fixar(chave, pedido, teto) {
      const segundos = Math.floor(agora().getTime() / 1000);
      const item: Item & ChaveTarefa & Record<string, unknown> = {
        ...chave,
        pedido,
        teto: Number(teto.teto),
        tetoOrigem: teto.origem,
        tetoItens: teto.itens.map((i) => ({ item: i.item, valor: Number(i.valor) })),
        disponivel: Number(teto.teto),
        reservado: 0,
        usado: 0,
        indeterminado: 0,
        lancamentos: [],
        criadoEm: agora().toISOString(),
        expiraEm: segundos + VALIDADE_S,
      };
      try {
        await doc.send(
          new PutCommand({
            TableName: tabela,
            Item: item,
            ConditionExpression: 'attribute_not_exists(userId)',
          }),
        );
        return paraEstado(item);
      } catch (e) {
        if (!condicaoFalhou(e)) throw e;
        const existente = await ler(chave);
        if (!existente) throw e;
        return existente;
      }
    },
    async registrarOfertas(chave, ofertas) {
      if (!ofertas.length) return;
      await doc.send(
        new UpdateCommand({
          TableName: tabela,
          Key: chave,
          UpdateExpression: 'SET ofertas = list_append(if_not_exists(ofertas, :vazio), :o)',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeValues: { ':vazio': [], ':o': ofertas },
        }),
      );
    },
    async guardarConsulta(chave, consulta) {
      const dados = JSON.stringify(consulta.dados);
      if (Buffer.byteLength(dados) > MAX_CONSULTA_BYTES) return;
      await doc.send(
        new UpdateCommand({
          TableName: tabela,
          Key: chave,
          UpdateExpression: 'SET consultas = list_append(if_not_exists(consultas, :vazio), :c)',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeValues: {
            ':vazio': [],
            ':c': [{ chave: consulta.chave, rota: consulta.rota, dados }],
          },
        }),
      );
    },
    async atualizarPedido(chave, pedido) {
      await doc.send(
        new UpdateCommand({
          TableName: tabela,
          Key: chave,
          UpdateExpression: 'SET pedido = :p',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeValues: { ':p': pedido },
        }),
      );
    },
    gasto(chave) {
      return {
        async reservar(valor) {
          try {
            await doc.send(
              new UpdateCommand({
                TableName: tabela,
                Key: chave,
                UpdateExpression: 'SET disponivel = disponivel - :v, reservado = reservado + :v',
                ConditionExpression: 'attribute_exists(userId) AND disponivel >= :v',
                ExpressionAttributeValues: { ':v': Number(valor) },
              }),
            );
            return true;
          } catch (e) {
            if (condicaoFalhou(e)) return false;
            throw e;
          }
        },
        async concluir(valor, status, detalhe) {
          const v = Number(valor);
          const destino = {
            confirmado: 'usado = usado + :v',
            indeterminado: 'indeterminado = indeterminado + :v',
            liberado: 'disponivel = disponivel + :v',
          }[status];
          await doc.send(
            new UpdateCommand({
              TableName: tabela,
              Key: chave,
              UpdateExpression: `SET reservado = reservado - :v, ${destino}, lancamentos = list_append(lancamentos, :l)`,
              ConditionExpression: 'reservado >= :v',
              ExpressionAttributeValues: {
                ':v': v,
                ':l': [{ status, valor: v, em: agora().toISOString(), ...detalhe }],
              },
            }),
          );
        },
      };
    },
  };
}

/** Mesmas regras em memória: CLI local e testes. */
export function criarRegistroEmMemoria(): RegistroTarefas & {
  itens: Map<string, EstadoTarefa & { lancamentos: unknown[]; ofertas?: OfertaReservavel[] }>;
} {
  const itens = new Map<
    string,
    EstadoTarefa & { lancamentos: unknown[]; ofertas?: OfertaReservavel[] }
  >();
  const k = (c: ChaveTarefa) => `${c.userId}#${c.tarefaId}`;
  return {
    itens,
    ler: (c) => Promise.resolve(itens.get(k(c))),
    fixar(c, pedido, teto) {
      const atual = itens.get(k(c));
      if (atual) return Promise.resolve(atual);
      const novo = { pedido, teto, disponivel: teto.teto, lancamentos: [] };
      itens.set(k(c), novo);
      return Promise.resolve(novo);
    },
    registrarOfertas(c, ofertas) {
      const t = itens.get(k(c));
      if (t) t.ofertas = [...(t.ofertas ?? []), ...ofertas];
      return Promise.resolve();
    },
    guardarConsulta(c, consulta) {
      const t = itens.get(k(c));
      if (t) t.consultas = [...(t.consultas ?? []), structuredClone(consulta)];
      return Promise.resolve();
    },
    atualizarPedido(c, pedido) {
      const t = itens.get(k(c));
      if (t) t.pedido = pedido;
      return Promise.resolve();
    },
    gasto(c) {
      return {
        reservar(valor) {
          const t = itens.get(k(c));
          if (!t || t.disponivel < valor) return Promise.resolve(false);
          t.disponivel -= valor;
          return Promise.resolve(true);
        },
        concluir(valor, status, detalhe) {
          const t = itens.get(k(c));
          if (t) {
            if (status === 'liberado') t.disponivel += valor;
            t.lancamentos.push({ status, valor, ...detalhe });
          }
          return Promise.resolve();
        },
      };
    },
  };
}
