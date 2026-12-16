import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  criarServidor,
  processarInvocacao,
  type Evento,
  type RuntimeDeps,
} from '../src/runtime.js';
import { Orcamento } from '../src/pagamento/orcamento.js';
import { criarRegistroEmMemoria } from '../src/pagamento/registro-tarefas.js';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SELLER = '0x1111111111111111111111111111111111111111';

/** Modelo que registra o pedido, tenta uma compra e responde. */
function deps(): RuntimeDeps {
  let passo = 0;
  return {
    modelId: 'teste',
    sellerUrl: 'http://seller',
    converse: () => {
      passo++;
      const tool = (name: string, input: unknown) => ({
        stopReason: 'tool_use' as const,
        output: {
          message: {
            role: 'assistant' as const,
            content: [{ toolUse: { toolUseId: `t${passo}`, name, input: input as never } }],
          },
        },
        $metadata: {},
        metrics: undefined,
        usage: undefined,
      });
      if (passo === 1)
        return Promise.resolve(tool('registrar_pedido', { modo: 'guia_local', destino: 'santos' }));
      if (passo === 2)
        return Promise.resolve(
          tool('comprar_consulta', {
            rota: '/bilheteria/cotacoes',
            parametros: {},
            motivo: 'vagas',
          }),
        );
      return Promise.resolve({
        stopReason: 'end_turn' as const,
        output: { message: { role: 'assistant' as const, content: [{ text: 'pronto' }] } },
        $metadata: {},
        metrics: undefined,
        usage: undefined,
      });
    },
    criarOrcamento: (teto) =>
      new Orcamento({ teto, rede: 'eip155:84532', ativo: USDC, recebedores: [SELLER] }),
    criarComprador: (orcamento) => (url) => {
      const d = orcamento.reservar(url, {
        network: 'eip155:84532',
        asset: USDC,
        payTo: SELLER,
        amount: '30000',
      });
      if (!d.ok) return Promise.resolve({ status: 'bloqueado', motivo: d.motivo });
      orcamento.confirmar(d.reservaId, '0xtx');
      return Promise.resolve({
        status: 'pago',
        dados: { sessoes: ['10:00'] },
        valor: 30_000n,
        transacao: '0xtx',
      });
    },
  };
}

const corpo = (extra: Record<string, unknown> = {}) => ({
  userId: 'sub-123',
  messages: [{ role: 'user', content: [{ text: 'Estou no Aquário, o que fazer?' }] }],
  ...extra,
});

describe('processarInvocacao', () => {
  it('emite status, resposta com teto calculado, dados comprados e recibo', async () => {
    const eventos: Evento[] = [];
    await processarInvocacao(corpo(), deps(), (e) => eventos.push(e));
    expect(eventos.map((e) => e.type)).toEqual(['status', 'resposta', 'dados', 'recibo']);
    expect(eventos[2]).toEqual({
      type: 'dados',
      compras: [{ rota: '/bilheteria/cotacoes', dados: { sessoes: ['10:00'] } }],
    });
    expect(eventos[1]).toMatchObject({
      text: 'pronto',
      modo: 'guia_local',
      cenario: {},
      teto: { usdc: '0.07', origem: 'calculado', limiteMaximoUsdc: '0.50' },
    });
    expect(eventos[3]).toMatchObject({
      gastoUsdc: '0.03',
      lancamentos: [{ status: 'confirmado', transacao: '0xtx' }],
    });
  });

  it('teto manual 0 desativa compras', async () => {
    const eventos: Evento[] = [];
    await processarInvocacao(corpo({ tetoManualUsdc: '0' }), deps(), (e) => eventos.push(e));
    expect(eventos[2]).toMatchObject({ gastoUsdc: '0.00', lancamentos: [{ status: 'bloqueado' }] });
  });

  it('com tarefaId, o teto da tarefa fica gravado no registro do usuário', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefaId = '8f14e45f-ceea-4672-a8f2-2b5b1f4e1c3a';
    await processarInvocacao(corpo({ tarefaId }), { ...deps(), registro }, () => undefined);
    const chaves = [...registro.itens.keys()];
    expect(chaves).toHaveLength(1);
    expect(chaves[0]).toMatch(new RegExp(`#${tarefaId}$`));
  });

  it('recusa corpo sem userId', async () => {
    await expect(processarInvocacao({ messages: [] }, deps(), () => undefined)).rejects.toThrow();
  });
});

describe('servidor HTTP do AgentCore', () => {
  const server = criarServidor(() => Promise.resolve(deps()));
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(
    () =>
      new Promise<void>((r) =>
        server.close(() => {
          r();
        }),
      ),
  );

  it('GET /ping', async () => {
    const res = await fetch(`${base}/ping`);
    expect(await res.json()).toEqual({ status: 'Healthy' });
  });

  it('POST /invocations responde NDJSON', async () => {
    const res = await fetch(`${base}/invocations`, {
      method: 'POST',
      body: JSON.stringify(corpo()),
    });
    expect(res.headers.get('content-type')).toBe('application/x-ndjson');
    const linhas = (await res.text())
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Evento);
    expect(linhas.map((e) => e.type)).toEqual(['status', 'resposta', 'dados', 'recibo']);
  });

  it('corpo inválido vira 400 com evento de erro', async () => {
    const res = await fetch(`${base}/invocations`, { method: 'POST', body: '{"x":1}' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Evento).type).toBe('error');
  });

  it('rota desconhecida é 404', async () => {
    expect((await fetch(`${base}/outra`)).status).toBe(404);
  });
});
