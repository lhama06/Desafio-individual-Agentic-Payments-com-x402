import { describe, expect, it } from 'vitest';
import type { CalculoTeto } from '../src/agente/pedido.js';
import {
  criarRegistroDynamo,
  criarRegistroEmMemoria,
  valorTransferivel,
} from '../src/pagamento/registro-tarefas.js';

const chave = { userId: 'u1', tarefaId: 't1' };
const pedido = { modo: 'dicas', destino: 'santos', pessoas: 2 } as never;
const teto: CalculoTeto = {
  teto: 50_000n,
  itens: [{ item: 'base', valor: 50_000n }],
  origem: 'calculado',
};

function falhaCondicional() {
  return Object.assign(new Error('condição'), { name: 'ConditionalCheckFailedException' });
}

/** DynamoDB falso: grava os comandos e responde conforme o roteiro. */
function docFalso(respostas: ((cmd: { input: Record<string, unknown> }) => unknown)[]) {
  const comandos: { nome: string; input: Record<string, unknown> }[] = [];
  let i = 0;
  return {
    comandos,
    send: (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      comandos.push({ nome: cmd.constructor.name, input: cmd.input });
      const r = respostas[i++];
      try {
        return Promise.resolve(r ? r(cmd) : {});
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
  };
}

const item = {
  pedido,
  teto: 50_000,
  tetoOrigem: 'calculado',
  tetoItens: [{ item: 'base', valor: 50_000 }],
  disponivel: 20_000,
};

describe('registro de tarefas no DynamoDB', () => {
  it('fixa o teto com escrita condicional e devolve o estado', async () => {
    const doc = docFalso([() => ({})]);
    const r = criarRegistroDynamo('tabela', doc, () => new Date(0));
    const estado = await r.fixar(chave, pedido, teto);
    expect(estado.disponivel).toBe(50_000n);
    expect(doc.comandos[0]?.nome).toBe('PutCommand');
    expect(doc.comandos[0]?.input.ConditionExpression).toBe('attribute_not_exists(userId)');
  });

  it('tarefa nova recebe na hora os fundos não usados das anteriores, numa transação', async () => {
    const doc = docFalso([
      () => ({}),
      () => ({
        Items: [
          { tarefaId: 'velha2', fundosExtra: 200_000, disponivel: 50_000, criadoEm: '2026-12-15' },
          { tarefaId: 'velha1', fundosExtra: 100_000, disponivel: 300_000, criadoEm: '2026-12-14' },
        ],
      }),
      () => ({}),
      () => ({}),
      () => ({
        Item: {
          ...item,
          teto: 300_000 + 150_000,
          disponivel: 450_000,
          fundosExtra: 150_000,
          fundosRecebidos: 150_000,
        },
      }),
    ]);
    const padrao: CalculoTeto = { teto: 300_000n, itens: [], origem: 'padrao' };
    const estado = await criarRegistroDynamo('t', doc, () => new Date(0)).fixar(
      { userId: 'u1', tarefaId: 'nova' },
      pedido,
      padrao,
    );
    expect(doc.comandos.map((c) => c.nome)).toEqual([
      'PutCommand',
      'QueryCommand',
      'TransactWriteCommand',
      'TransactWriteCommand',
      'GetCommand',
    ]);
    // O DynamoDB recusa atributo de chave no filtro (bug do reteste v9): só atributos comuns.
    const filtro = String(doc.comandos[1]?.input.FilterExpression);
    expect(filtro).not.toMatch(/tarefaId|userId/);
    // Mais antiga primeiro: da velha1 passa a sobra dos fundos (0,10), não o teto padrão dela.
    const t1 = doc.comandos[2]?.input as {
      TransactItems: {
        Update: {
          Key: unknown;
          ConditionExpression: string;
          ExpressionAttributeValues: Record<string, unknown>;
        };
      }[];
    };
    expect(t1.TransactItems[0]?.Update.Key).toEqual({ userId: 'u1', tarefaId: 'velha1' });
    expect(t1.TransactItems[0]?.Update.ConditionExpression).toBe(
      'disponivel >= :v AND fundosExtra >= :v',
    );
    expect(t1.TransactItems[0]?.Update.ExpressionAttributeValues[':v']).toBe(100_000);
    expect(t1.TransactItems[1]?.Update.Key).toEqual({ userId: 'u1', tarefaId: 'nova' });
    expect(t1.TransactItems[1]?.Update.ExpressionAttributeValues[':maxAntes']).toBe(400_000);
    // Da velha2 só o que sobrou do saldo (0,05).
    const t2 = doc.comandos[3]?.input as typeof t1;
    expect(t2.TransactItems[0]?.Update.ExpressionAttributeValues[':v']).toBe(50_000);
    expect(estado.teto.teto).toBe(450_000n);
    expect(estado.fundos).toEqual({ extra: 150_000n, recebidos: 150_000n });
  });

  it('a própria tarefa nunca é origem, e uma falha na passagem não derruba a mensagem', async () => {
    const doc = docFalso([
      () => ({}),
      () => ({ Items: [{ tarefaId: 't1', fundosExtra: 100_000, disponivel: 100_000 }] }),
      () => ({ Item: item }),
    ]);
    await criarRegistroDynamo('t', doc).fixar(chave, pedido, teto);
    expect(doc.comandos.map((c) => c.nome)).toEqual(['PutCommand', 'QueryCommand']);

    const quebra = docFalso([
      () => ({}),
      () => {
        throw Object.assign(new Error('filtro inválido'), { name: 'ValidationException' });
      },
      () => ({ Item: item }),
    ]);
    const estado = await criarRegistroDynamo('t', quebra).fixar(chave, pedido, teto);
    expect(estado.teto.teto).toBe(50_000n);
  });

  it('teto manual 0 (compras desativadas) não puxa fundos de outras tarefas', async () => {
    const doc = docFalso([() => ({})]);
    await criarRegistroDynamo('t', doc).fixar(chave, pedido, { ...teto, teto: 0n });
    expect(doc.comandos.map((c) => c.nome)).toEqual(['PutCommand']);
  });

  it('se outra tarefa levou a sobra antes, a transação falha e segue sem crédito duplo', async () => {
    const doc = docFalso([
      () => ({}),
      () => ({ Items: [{ tarefaId: 'velha', fundosExtra: 100_000, disponivel: 100_000 }] }),
      () => {
        throw Object.assign(new Error('x'), { name: 'TransactionCanceledException' });
      },
    ]);
    const estado = await criarRegistroDynamo('t', doc).fixar(chave, pedido, teto);
    expect(estado.teto.teto).toBe(50_000n);
    expect(doc.comandos).toHaveLength(3);
  });

  it('sem espaço até 0,50 nada é transferido', () => {
    expect(valorTransferivel({ extra: 200_000n, disponivel: 200_000n }, 0n)).toBe(0n);
    expect(valorTransferivel({ extra: 200_000n, disponivel: 300_000n }, 150_000n)).toBe(150_000n);
  });

  it('se a tarefa já existe, vale o teto gravado', async () => {
    const doc = docFalso([
      () => {
        throw falhaCondicional();
      },
      () => ({ Item: item }),
    ]);
    const estado = await criarRegistroDynamo('tabela', doc).fixar(chave, pedido, teto);
    expect(estado.disponivel).toBe(20_000n);
    expect(estado.teto.teto).toBe(50_000n);
  });

  it('propaga erros que não são de condição', async () => {
    const doc = docFalso([
      () => {
        throw new Error('rede');
      },
    ]);
    await expect(criarRegistroDynamo('t', doc as never).fixar(chave, pedido, teto)).rejects.toThrow(
      'rede',
    );
  });

  it('lê a tarefa ou devolve vazio', async () => {
    const doc = docFalso([() => ({ Item: item }), () => ({})]);
    const r = criarRegistroDynamo('t', doc);
    expect((await r.ler(chave))?.disponivel).toBe(20_000n);
    expect(await r.ler(chave)).toBeUndefined();
  });

  it('reserva só se couber no saldo; recusa quando a condição falha', async () => {
    const doc = docFalso([
      () => ({}),
      () => {
        throw falhaCondicional();
      },
      () => {
        throw new Error('outro');
      },
    ]);
    const g = criarRegistroDynamo('t', doc).gasto(chave);
    expect(await g.reservar(10_000n)).toBe(true);
    expect(doc.comandos[0]?.input.ConditionExpression).toContain('disponivel >= :v');
    expect(await g.reservar(10_000n)).toBe(false);
    await expect(g.reservar(1n)).rejects.toThrow('outro');
  });

  it('concluir move o valor reservado e grava o lançamento', async () => {
    const doc = docFalso([() => ({}), () => ({}), () => ({})]);
    const g = criarRegistroDynamo('t', doc, () => new Date(0)).gasto(chave);
    await g.concluir(10_000n, 'confirmado', { recurso: '/a', transacao: '0x1' });
    await g.concluir(10_000n, 'liberado', { recurso: '/a', motivo: 'x' });
    await g.concluir(10_000n, 'indeterminado', { recurso: '/a', motivo: 'rede' });
    const exprs = doc.comandos.map((c) => String(c.input.UpdateExpression));
    expect(exprs[0]).toContain('usado = usado + :v');
    expect(exprs[1]).toContain('disponivel = disponivel + :v');
    expect(exprs[2]).toContain('indeterminado = indeterminado + :v');
  });
});

describe('consultas e pedido da tarefa no DynamoDB', () => {
  it('guarda a consulta comprada como texto, devolve-a na leitura e atualiza só o pedido', async () => {
    const doc = docFalso([
      () => ({}),
      () => ({}),
      () => ({
        Item: {
          ...item,
          consultas: [
            { chave: '/x?a=1', rota: '/x', dados: '{"ok":true}' },
            { chave: '/y', rota: '/y', dados: 'quebrado' },
          ],
          reservas: [{ codigo: 'SIM-1', totalBrl: 10, itens: [] }],
        },
      }),
    ]);
    const r = criarRegistroDynamo('tarefas', doc);
    await r.guardarConsulta(chave, { chave: '/x?a=1', rota: '/x', dados: { ok: true } });
    await r.atualizarPedido(chave, pedido);
    expect(doc.comandos[0]?.input).toMatchObject({
      UpdateExpression: 'SET consultas = list_append(if_not_exists(consultas, :vazio), :c)',
      ExpressionAttributeValues: { ':c': [{ chave: '/x?a=1', rota: '/x', dados: '{"ok":true}' }] },
    });
    expect(doc.comandos[1]?.input).toMatchObject({ UpdateExpression: 'SET pedido = :p' });
    const estado = await r.ler(chave);
    expect(estado?.consultas).toEqual([{ chave: '/x?a=1', rota: '/x', dados: { ok: true } }]);
    expect(estado?.reservas).toHaveLength(1);
  });

  it('não guarda consulta grande demais para o item', async () => {
    const doc = docFalso([]);
    await criarRegistroDynamo('tarefas', doc).guardarConsulta(chave, {
      chave: '/z',
      rota: '/z',
      dados: 'x'.repeat(70_000),
    });
    expect(doc.comandos).toHaveLength(0);
  });
});

describe('registro em memória', () => {
  it('mesmas regras: teto fixo, saldo atravessa chamadas', async () => {
    const r = criarRegistroEmMemoria();
    await r.fixar(chave, pedido, teto);
    await r.fixar(chave, pedido, { ...teto, teto: 1n });
    const g = r.gasto(chave);
    expect(await g.reservar(40_000n)).toBe(true);
    expect(await g.reservar(20_000n)).toBe(false);
    await g.concluir(40_000n, 'liberado', { recurso: '/a' });
    expect((await r.ler(chave))?.disponivel).toBe(50_000n);
    expect(await r.gasto({ userId: 'x', tarefaId: 'y' }).reservar(1n)).toBe(false);
  });

  it('registrarOfertas acumula as ofertas reserváveis na tarefa existente', async () => {
    const doc = docFalso([]);
    const r = criarRegistroDynamo('tabela', doc);
    const oferta = {
      tipo: 'hospedagem' as const,
      id: 'h1',
      destino: 'santos',
      checkin: '2027-01-15',
      checkout: '2027-01-17',
      hospedes: 2,
      totalBrl: 500,
    };
    await r.registrarOfertas(chave, []);
    expect(doc.comandos).toHaveLength(0);
    await r.registrarOfertas(chave, [oferta]);
    expect(doc.comandos[0]?.input).toMatchObject({
      UpdateExpression: 'SET ofertas = list_append(if_not_exists(ofertas, :vazio), :o)',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: { ':vazio': [], ':o': [oferta] },
    });
  });
});
