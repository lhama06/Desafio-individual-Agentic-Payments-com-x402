import { describe, expect, it } from 'vitest';
import { atomicoParaUsdc, processarFundos, resumoDosFundos } from '../src/reservas/fundos.js';

const TAREFA = '11111111-1111-4111-8111-111111111111';
const PEDIDO = '33333333-3333-4333-8333-333333333333';
const AGORA = new Date('2026-12-15T12:00:00Z');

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

const deps = (doc: ReturnType<typeof docFalso>) => ({ doc, tabela: 't', agora: () => AGORA });
const corpo = (valorUsdc = '0.10', pedidoId = PEDIDO) =>
  JSON.stringify({ tarefaId: TAREFA, pedidoId, valorUsdc });
const condicao = () => {
  throw Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });
};

describe('POST /fundos', () => {
  it('exige usuário autenticado e aceita só +0,10 ou +0,20', async () => {
    expect((await processarFundos(deps(docFalso([])), undefined, corpo())).status).toBe(401);
    for (const v of ['0.05', '0.50', '1', '-0.10']) {
      const r = await processarFundos(deps(docFalso([])), 'u1', corpo(v));
      expect(r).toEqual({ status: 400, corpo: { erro: 'pedido_invalido' } });
    }
  });

  it('soma ao teto e ao saldo com escrita condicional, no ledger da tarefa do dono', async () => {
    const doc = docFalso([
      () => ({ Attributes: { teto: 400_000, disponivel: 250_000, fundosExtra: 100_000 } }),
    ]);
    const r = await processarFundos(deps(doc), 'u1', corpo());
    expect(r).toEqual({
      status: 200,
      corpo: {
        adicionadoUsdc: '0.10',
        tetoUsdc: '0.40',
        disponivelUsdc: '0.25',
        fundosAdicionadosUsdc: '0.10',
        limiteMaximoUsdc: '0.50',
        podeAdicionarUsdc: '0.10',
      },
    });
    const input = doc.comandos[0]?.input as {
      Key: unknown;
      ConditionExpression: string;
      ExpressionAttributeValues: Record<string, unknown>;
    };
    expect(input.Key).toEqual({ userId: 'u1', tarefaId: TAREFA });
    expect(input.ConditionExpression).toContain('teto <= :maxAntes');
    expect(input.ConditionExpression).toContain('NOT contains(fundosIds, :id)');
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':v': 100_000,
      ':maxAntes': 400_000,
      ':l': [{ status: 'fundos_adicionados', valor: 100_000, pedidoId: PEDIDO }],
    });
  });

  it('clique repetido (mesmo pedidoId) não soma de novo', async () => {
    const doc = docFalso([
      condicao,
      () => ({
        Item: { teto: 400_000, disponivel: 400_000, fundosExtra: 100_000, fundosIds: [PEDIDO] },
      }),
    ]);
    const r = await processarFundos(deps(doc), 'u1', corpo());
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ repetido: true, tetoUsdc: '0.40' });
    expect(doc.comandos).toHaveLength(2);
  });

  it('passar de 0,50 USDC por tarefa é recusado e diz quanto ainda cabe', async () => {
    const doc = docFalso([condicao, () => ({ Item: { teto: 400_000, disponivel: 0 } })]);
    const r = await processarFundos(deps(doc), 'u1', corpo('0.20'));
    expect(r).toMatchObject({
      status: 409,
      corpo: { erro: 'limite_maximo', podeAdicionarUsdc: '0.10', limiteMaximoUsdc: '0.50' },
    });
  });

  it('tarefa de outro usuário ou inexistente: 404', async () => {
    const doc = docFalso([condicao, () => ({})]);
    expect((await processarFundos(deps(doc), 'u2', corpo())).status).toBe(404);
  });

  it('formata valores atômicos', () => {
    expect(atomicoParaUsdc(300_000)).toBe('0.30');
    expect(atomicoParaUsdc(10_000)).toBe('0.01');
    expect(resumoDosFundos({}).podeAdicionarUsdc).toBe('0.50');
  });
});
