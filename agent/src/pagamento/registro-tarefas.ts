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
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { OfertaReservavel } from '../agente/ofertas-reserva.js';
import type { CalculoTeto, Pedido } from '../agente/pedido.js';
import type { RegistroDeGasto } from './comprador.js';
import { LIMITE_ABSOLUTO } from './orcamento.js';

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

/**
 * Fundos que o usuário adicionou pelo botão do recibo (POST /fundos). `extra` é a parte do teto
 * paga pelo usuário que ainda está nesta tarefa; `recebidos`, o que veio de tarefas anteriores.
 */
export interface FundosDaTarefa {
  extra: bigint;
  recebidos: bigint;
}

export interface EstadoTarefa {
  pedido: Pedido;
  /** `teto.teto` já inclui os fundos adicionados ou recebidos. */
  teto: CalculoTeto;
  /** Quanto ainda pode ser reservado nesta tarefa. */
  disponivel: bigint;
  fundos?: FundosDaTarefa;
  consultas?: ConsultaComprada[];
  reservas?: ReservaDaTarefa[];
}

/** Acima disso a consulta não é guardada (o item do DynamoDB tem limite de 400 KB). */
const MAX_CONSULTA_BYTES = 60_000;

export interface RegistroTarefas {
  ler(chave: ChaveTarefa): Promise<EstadoTarefa | undefined>;
  /**
   * Fixa pedido e teto se a tarefa ainda não existe; senão devolve o que já estava gravado.
   * Tarefa nova com teto maior que zero recebe na hora os fundos adicionados e não usados das
   * tarefas anteriores do usuário, até o limite de 0,50 USDC.
   */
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
  fundosExtra?: number;
  fundosRecebidos?: number;
}

/** Tarefa anterior com fundos do usuário ainda não usados. */
interface Sobra {
  tarefaId: string;
  fundosExtra: number;
  disponivel: number;
  criadoEm?: string;
}

/** Quanto passa de uma tarefa anterior: a sobra dos fundos do usuário, sem passar do espaço livre. */
export function valorTransferivel(sobra: { extra: bigint; disponivel: bigint }, espaco: bigint) {
  const v = [sobra.extra, sobra.disponivel, espaco].reduce((a, b) => (b < a ? b : a));
  return v > 0n ? v : 0n;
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
    fundos: {
      extra: BigInt(item.fundosExtra ?? 0),
      recebidos: BigInt(item.fundosRecebidos ?? 0),
    },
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

  /** Tarefas anteriores do usuário com fundos adicionados e ainda não usados, das mais antigas. */
  const sobras = async (chave: ChaveTarefa): Promise<Sobra[]> => {
    const achadas: Sobra[] = [];
    let inicio: Record<string, unknown> | undefined;
    for (let pagina = 0; pagina < 5; pagina++) {
      const r = (await doc.send(
        new QueryCommand({
          TableName: tabela,
          KeyConditionExpression: 'userId = :u',
          // Filtro só com atributos que não são chave (o DynamoDB recusa a chave no filtro);
          // a própria tarefa é tirada no código.
          FilterExpression: 'fundosExtra > :zero AND disponivel > :zero',
          ProjectionExpression: 'tarefaId, fundosExtra, disponivel, criadoEm',
          ExpressionAttributeValues: { ':u': chave.userId, ':zero': 0 },
          ConsistentRead: true,
          ...(inicio ? { ExclusiveStartKey: inicio } : {}),
        }),
      )) as unknown as { Items?: Sobra[]; LastEvaluatedKey?: Record<string, unknown> };
      achadas.push(...(r.Items ?? []).filter((i) => i.tarefaId !== chave.tarefaId));
      inicio = r.LastEvaluatedKey;
      if (!inicio) break;
    }
    return achadas.sort((a, b) => (a.criadoEm ?? '').localeCompare(b.criadoEm ?? ''));
  };

  /**
   * Move os fundos não usados das tarefas anteriores para a tarefa nova. Cada passagem é uma
   * transação: sai de uma só se entra na outra, e as condições impedem sacar duas vezes a mesma
   * sobra (duas tarefas novas ao mesmo tempo) ou passar de 0,50 USDC na tarefa nova.
   */
  const transferirFundos = async (chave: ChaveTarefa, tetoInicial: bigint): Promise<boolean> => {
    let espaco = LIMITE_ABSOLUTO - tetoInicial;
    let houve = false;
    for (const s of await sobras(chave)) {
      const v = valorTransferivel(
        { extra: BigInt(s.fundosExtra), disponivel: BigInt(s.disponivel) },
        espaco,
      );
      if (v <= 0n) break;
      const em = agora().toISOString();
      const n = Number(v);
      try {
        await doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: tabela,
                  Key: { userId: chave.userId, tarefaId: s.tarefaId },
                  UpdateExpression:
                    'SET teto = teto - :v, disponivel = disponivel - :v, fundosExtra = fundosExtra - :v, ' +
                    'fundosTransferidos = if_not_exists(fundosTransferidos, :zero) + :v, ' +
                    'lancamentos = list_append(lancamentos, :l)',
                  ConditionExpression: 'disponivel >= :v AND fundosExtra >= :v',
                  ExpressionAttributeValues: {
                    ':v': n,
                    ':zero': 0,
                    ':l': [{ status: 'fundos_transferidos', valor: n, para: chave.tarefaId, em }],
                  },
                },
              },
              {
                Update: {
                  TableName: tabela,
                  Key: chave,
                  UpdateExpression:
                    'SET teto = teto + :v, disponivel = disponivel + :v, ' +
                    'fundosExtra = if_not_exists(fundosExtra, :zero) + :v, ' +
                    'fundosRecebidos = if_not_exists(fundosRecebidos, :zero) + :v, ' +
                    'lancamentos = list_append(lancamentos, :l)',
                  ConditionExpression: 'attribute_exists(userId) AND teto <= :maxAntes',
                  ExpressionAttributeValues: {
                    ':v': n,
                    ':zero': 0,
                    ':maxAntes': Number(LIMITE_ABSOLUTO - v),
                    ':l': [{ status: 'fundos_recebidos', valor: n, de: s.tarefaId, em }],
                  },
                },
              },
            ],
          }),
        );
        espaco -= v;
        houve = true;
      } catch (e) {
        // Outra tarefa levou essa sobra antes: segue para a próxima.
        if ((e as { name?: string }).name !== 'TransactionCanceledException') throw e;
      }
    }
    return houve;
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
      } catch (e) {
        if (!condicaoFalhou(e)) throw e;
        const existente = await ler(chave);
        if (!existente) throw e;
        return existente;
      }
      // Compras desativadas (teto manual 0): os fundos ficam guardados para outra tarefa.
      if (teto.teto <= 0n) return paraEstado(item);
      // A passagem de fundos nunca derruba a mensagem: se falhar, a sobra fica na tarefa anterior.
      try {
        if (!(await transferirFundos(chave, teto.teto))) return paraEstado(item);
      } catch (e) {
        console.error('Falha ao passar fundos para a tarefa nova', {
          errorType: e instanceof Error ? e.name : 'Unknown',
        });
      }
      return (await ler(chave)) ?? paraEstado(item);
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
  /** O que o POST /fundos faz no DynamoDB (para testes). */
  adicionarFundos(c: ChaveTarefa, valor: bigint): boolean;
} {
  const itens = new Map<
    string,
    EstadoTarefa & { lancamentos: unknown[]; ofertas?: OfertaReservavel[] }
  >();
  const k = (c: ChaveTarefa) => `${c.userId}#${c.tarefaId}`;
  return {
    itens,
    ler: (c) => Promise.resolve(itens.get(k(c))),
    adicionarFundos(c, valor) {
      const t = itens.get(k(c));
      if (!t || t.teto.teto + valor > LIMITE_ABSOLUTO) return false;
      t.teto = { ...t.teto, teto: t.teto.teto + valor };
      t.disponivel += valor;
      t.fundos = { extra: (t.fundos?.extra ?? 0n) + valor, recebidos: t.fundos?.recebidos ?? 0n };
      t.lancamentos.push({ status: 'fundos_adicionados', valor });
      return true;
    },
    fixar(c, pedido, teto) {
      const atual = itens.get(k(c));
      if (atual) return Promise.resolve(atual);
      const novo: EstadoTarefa & { lancamentos: unknown[] } = {
        pedido,
        teto,
        disponivel: teto.teto,
        fundos: { extra: 0n, recebidos: 0n },
        lancamentos: [],
      };
      if (teto.teto > 0n) {
        for (const [chave, t] of itens) {
          if (!chave.startsWith(`${c.userId}#`) || !t.fundos) continue;
          const v = valorTransferivel(
            { extra: t.fundos.extra, disponivel: t.disponivel },
            LIMITE_ABSOLUTO - novo.teto.teto,
          );
          if (v <= 0n) continue;
          t.teto = { ...t.teto, teto: t.teto.teto - v };
          t.disponivel -= v;
          t.fundos = { ...t.fundos, extra: t.fundos.extra - v };
          novo.teto = { ...novo.teto, teto: novo.teto.teto + v };
          novo.disponivel += v;
          novo.fundos = {
            extra: (novo.fundos?.extra ?? 0n) + v,
            recebidos: (novo.fundos?.recebidos ?? 0n) + v,
          };
        }
      }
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
