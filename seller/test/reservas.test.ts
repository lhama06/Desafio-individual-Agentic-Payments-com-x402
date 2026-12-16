import { describe, expect, it } from 'vitest';
import { findDestino } from '../src/data/destinos.js';
import { disponibilidadeHospedagem, listarHospedagens } from '../src/data/hospedagens.js';
import {
  foraDoCenario,
  processarCancelamento,
  processarReserva,
} from '../src/reservas/processar.js';
import {
  avaliarReserva,
  calcularCancelamento,
  type OfertaReservavel,
  type ReservaGravada,
} from '../src/reservas/reserva.js';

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

/** Reserva gravada a partir da avaliação real (com política e diária). */
function reservaGravada(): ReservaGravada {
  const o = ofertaDisponivel();
  const a = avaliarReserva(pedido(o), [o], AGORA);
  if (!a.ok) throw new Error('avaliação');
  return {
    reservaId: RESERVA,
    codigo: 'SIM-22222222',
    itens: a.itens,
    totalBrl: a.totalBrl,
    confirmadaEm: AGORA.toISOString(),
  };
}

describe('datas repetidas', () => {
  it('outra reserva ativa nas mesmas datas pede confirmação, e com ela a reserva segue', async () => {
    const o = ofertaDisponivel();
    const outra = { ...reservaGravada(), codigo: 'SIM-AAAAAAAA', reservaId: TAREFA };
    outra.itens = outra.itens.map((i) => ({ ...i, id: 'outra', nome: 'Outra pousada' }));
    const doc = docFalso([() => ({ Item: { ofertas: [o], reservas: [outra] } })]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r.status).toBe(409);
    expect(r.corpo).toMatchObject({
      erro: 'datas_ja_reservadas',
      detalhes: [{ codigo: 'SIM-AAAAAAAA', nome: 'Outra pousada' }],
    });
    const doc2 = docFalso([() => ({ Item: { ofertas: [o], reservas: [outra] } }), () => ({})]);
    const ok = await processarReserva(
      deps(doc2),
      'u1',
      JSON.stringify({ ...pedido(o), confirmarDatasRepetidas: true }),
    );
    expect(ok.status).toBe(201);
  });

  it('reserva cancelada não conta como datas repetidas', async () => {
    const o = ofertaDisponivel();
    const cancelada = { ...reservaGravada(), cancelamento: {} as never };
    const doc = docFalso([() => ({ Item: { ofertas: [o], reservas: [cancelada] } }), () => ({})]);
    expect((await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)))).status).toBe(201);
  });
});

describe('cancelamento', () => {
  it('dentro do prazo: sem multa e reembolso total', () => {
    const r = reservaGravada();
    const c = calcularCancelamento(r, AGORA);
    expect(c).toMatchObject({
      ok: true,
      cancelamento: { dentroDoPrazoGratis: true, multaBrl: 0, reembolsoBrl: r.totalBrl },
    });
  });

  it('fora do prazo: multa pela política e reembolso do resto; depois do check-in, não cancela', () => {
    const r = reservaGravada();
    const item = r.itens[0];
    if (!item?.politica) throw new Error('política');
    const vespera = new Date('2027-01-14T17:00:00Z'); // 1 dia antes do check-in (14:00 BRT)
    const c = calcularCancelamento(r, vespera);
    if (!c.ok) throw new Error(c.erro);
    const m = item.politica.multa;
    const esperada =
      m.tipo === 'diarias'
        ? (item.diariaMediaBrl ?? 0) * m.quantidade
        : Math.round(r.totalBrl * m.valor) / 100;
    expect(c.cancelamento.dentroDoPrazoGratis).toBe(false);
    expect(c.cancelamento.multaBrl).toBeCloseTo(esperada, 2);
    expect(c.cancelamento.reembolsoBrl).toBeCloseTo(r.totalBrl - esperada, 2);
    expect(c.cancelamento.politica).toContain('multa');
    expect(calcularCancelamento(r, new Date('2027-01-16T12:00:00Z'))).toEqual({
      ok: false,
      erro: 'checkin_ja_passou',
    });
  });

  it('só acha a reserva na tarefa do próprio usuário, grava uma vez e libera as datas', async () => {
    const r = reservaGravada();
    const corpo = JSON.stringify({ tarefaId: TAREFA, codigo: r.codigo });
    expect((await processarCancelamento(deps(docFalso([])), undefined, corpo)).status).toBe(401);
    const vazio = docFalso([() => ({})]);
    expect((await processarCancelamento(deps(vazio), 'outro', corpo)).status).toBe(404);
    expect(vazio.comandos[0]?.input).toMatchObject({ Key: { userId: 'outro', tarefaId: TAREFA } });

    const doc = docFalso([() => ({ Item: { reservas: [r] } }), () => ({})]);
    const ok = await processarCancelamento(deps(doc), 'u1', corpo);
    expect(ok).toMatchObject({
      status: 200,
      corpo: { codigo: r.codigo, cancelamento: { multaBrl: 0 } },
    });
    expect(doc.comandos[1]?.input).toMatchObject({
      UpdateExpression: 'SET reservas[0].cancelamento = :c DELETE reservaItens :itens',
      ConditionExpression:
        'reservas[0].codigo = :cod AND attribute_not_exists(reservas[0].cancelamento)',
    });

    // Repetir devolve o mesmo cancelamento sem gravar de novo.
    const c = ok.corpo.cancelamento;
    const doc2 = docFalso([() => ({ Item: { reservas: [{ ...r, cancelamento: c }] } })]);
    const de_novo = await processarCancelamento(deps(doc2), 'u1', corpo);
    expect(de_novo).toMatchObject({ status: 200, corpo: { repetido: true, cancelamento: c } });
    expect(doc2.comandos).toHaveLength(1);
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

describe('cenário desatualizado', () => {
  it('ficha de outras datas ou outro grupo não é reservada; a do pedido atual é', async () => {
    const o = ofertaDisponivel();
    const antigo = { checkin: o.checkin, checkout: o.checkout, pessoas: o.hospedes + 2 };
    const doc = docFalso([() => ({ Item: { pedido: antigo, ofertas: [o] } })]);
    const r = await processarReserva(deps(doc), 'u1', JSON.stringify(pedido(o)));
    expect(r).toMatchObject({ status: 409, corpo: { erro: 'cenario_desatualizado' } });
    expect(doc.comandos).toHaveLength(1);

    const atual = { checkin: o.checkin, checkout: o.checkout, pessoas: o.hospedes };
    const doc2 = docFalso([() => ({ Item: { pedido: atual, ofertas: [o] } }), () => ({})]);
    expect((await processarReserva(deps(doc2), 'u1', JSON.stringify(pedido(o)))).status).toBe(201);
  });

  it('pedido sem datas ou sem grupo não restringe', () => {
    const i = [{ id: 'a', checkin: '2027-01-15', checkout: '2027-01-17', hospedes: 2 }];
    expect(foraDoCenario(i, undefined)).toEqual([]);
    expect(foraDoCenario(i, {})).toEqual([]);
    expect(foraDoCenario(i, { checkout: '2027-01-18' })).toHaveLength(1);
  });
});
