import { describe, expect, it } from 'vitest';
import { findDestino } from '../src/data/destinos.js';
import { disponibilidadeHospedagem, listarHospedagens } from '../src/data/hospedagens.js';
import { processarReserva } from '../src/reservas/processar.js';
import { avaliarReserva, type OfertaReservavel } from '../src/reservas/reserva.js';

const AGORA = new Date('2026-12-13T12:00:00Z');
const TAREFA = '11111111-1111-4111-8111-111111111111';
const RESERVA = '22222222-2222-4222-8222-222222222222';
const datas = { checkin: '2027-01-15', checkout: '2027-01-17', hospedes: 2 };

/** Uma hospedagem de Santos disponível nessas datas, com o preço que o seller devolve. */
function ofertaDisponivel(): OfertaReservavel {
  const santos = findDestino('santos');
  if (!santos) throw new Error('destino de teste');
  const r = disponibilidadeHospedagem(
    { destino: santos, ids: listarHospedagens(santos).map((h) => h.id), ...datas },
    AGORA,
    '',
  );
  const h = r.hospedagens.find((x) => 'disponivel' in x && x.disponivel);
  if (!h || !('preco' in h)) throw new Error('sem hospedagem disponível no teste');
  return { tipo: 'hospedagem', id: h.id, destino: 'santos', ...datas, totalBrl: h.preco.total };
}

function pedido(oferta: OfertaReservavel, escopo = 'hospedagem') {
  return {
    tarefaId: TAREFA,
    reservaId: RESERVA,
    escopo: escopo as 'hospedagem',
    itens: [
      {
        tipo: 'hospedagem' as const,
        id: oferta.id,
        checkin: oferta.checkin,
        checkout: oferta.checkout,
        hospedes: oferta.hospedes,
      },
    ],
  };
}

describe('avaliarReserva', () => {
  it('aceita item consultado na tarefa com o mesmo preço', () => {
    const o = ofertaDisponivel();
    const r = avaliarReserva(pedido(o), [o], AGORA);
    expect(r).toMatchObject({ ok: true, totalBrl: o.totalBrl });
  });

  it('recusa item que o agente não consultou nesta tarefa', () => {
    const o = ofertaDisponivel();
    expect(avaliarReserva(pedido(o), [], AGORA)).toMatchObject({
      ok: false,
      status: 403,
      erro: 'item_nao_consultado',
    });
  });

  it('recusa quando o preço mudou e pede nova confirmação', () => {
    const o = ofertaDisponivel();
    const r = avaliarReserva(pedido(o), [{ ...o, totalBrl: o.totalBrl - 10 }], AGORA);
    expect(r).toMatchObject({ ok: false, status: 409, erro: 'preco_mudou' });
  });

  it('transporte ainda não pode ser reservado nesta versão', () => {
    const o = ofertaDisponivel();
    expect(avaliarReserva(pedido(o, 'ambos'), [o], AGORA)).toMatchObject({
      ok: false,
      status: 422,
    });
  });
});

/** DynamoDB falso: responde conforme o roteiro e grava os comandos. */
function docFalso(respostas: (() => unknown)[]) {
  const comandos: { nome: string; input: Record<string, unknown> }[] = [];
  let i = 0;
  return {
    comandos,
    send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      comandos.push({ nome: cmd.constructor.name, input: cmd.input });
      try {
        return Promise.resolve(respostas[i++]?.() ?? {});
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
  };
}

const deps = (doc: ReturnType<typeof docFalso>) => ({
  doc: doc as never,
  tabela: 'tarefas',
  agora: () => AGORA,
});

describe('processarReserva', () => {
  it('sem usuário do token: 401', async () => {
    const r = await processarReserva(deps(docFalso([])), undefined, '{}');
    expect(r.status).toBe(401);
  });

  it('corpo inválido: 400', async () => {
    expect((await processarReserva(deps(docFalso([])), 'u1', 'x')).status).toBe(400);
    expect((await processarReserva(deps(docFalso([])), 'u1', '{}')).status).toBe(400);
  });

  it('tarefa de outro usuário ou inexistente: 404', async () => {
    const o = ofertaDisponivel();
    const doc = docFalso([() => ({})]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r.status).toBe(404);
    expect(doc.comandos[0]?.input).toMatchObject({ Key: { userId: 'u1', tarefaId: TAREFA } });
  });

  it('grava a reserva simulada uma única vez por reservaId', async () => {
    const o = ofertaDisponivel();
    const doc = docFalso([() => ({ Item: { ofertas: [o] } }), () => ({})]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r.status).toBe(201);
    expect(r.corpo).toMatchObject({
      reserva: { codigo: 'SIM-22222222', simulada: true, totalBrl: o.totalBrl, por: 'u1' },
    });
    expect(doc.comandos[1]?.input).toMatchObject({
      ConditionExpression:
        'attribute_exists(userId) AND NOT contains(reservaIds, :rid) AND NOT contains(reservaItens, :i0)',
      ExpressionAttributeValues: expect.objectContaining({
        ':i0': `hospedagem#${o.id}#${o.checkin}#${o.checkout}`,
      }) as unknown,
    });
  });

  it('mesma reserva confirmada duas vezes: 409', async () => {
    const o = ofertaDisponivel();
    const doc = docFalso([
      () => ({ Item: { ofertas: [o] } }),
      () => {
        throw Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' });
      },
    ]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r).toEqual({ status: 409, corpo: { erro: 'reserva_ja_registrada' } });
  });

  it('item fora das ofertas da tarefa não é gravado', async () => {
    const o = ofertaDisponivel();
    const doc = docFalso([() => ({ Item: {} })]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r.status).toBe(403);
    expect(doc.comandos).toHaveLength(1);
  });

  it('a mesma hospedagem nas mesmas datas não é reservada de novo com outro reservaId', async () => {
    const o = ofertaDisponivel();
    const chave = `hospedagem#${o.id}#${o.checkin}#${o.checkout}`;
    const doc = docFalso([() => ({ Item: { ofertas: [o], reservaItens: new Set([chave]) } })]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r).toEqual({ status: 409, corpo: { erro: 'item_ja_reservado' } });
    expect(doc.comandos).toHaveLength(1);
  });
});

describe('CORS das reservas', () => {
  it('devolve a origem pedida só se estiver na lista', async () => {
    const { origemPermitida } = await import('../src/reservas/processar.js');
    const lista = 'https://d1.cloudfront.net,http://127.0.0.1:4173';
    expect(origemPermitida(lista, 'http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
    expect(origemPermitida(lista, undefined)).toBe('https://d1.cloudfront.net');
  });
});
