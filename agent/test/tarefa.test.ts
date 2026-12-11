import type { ConverseCommandOutput, Message } from '@aws-sdk/client-bedrock-runtime';
import { describe, expect, it } from 'vitest';
import { calcularTeto, type Pedido } from '../src/agente/pedido.js';
import { executarTarefa, FERRAMENTAS, type TarefaDeps } from '../src/agente/tarefa.js';
import type { ResultadoCompra } from '../src/pagamento/comprador.js';
import { Orcamento, usdcParaAtomico } from '../src/pagamento/orcamento.js';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SELLER = '0x1111111111111111111111111111111111111111';
const REDE = 'eip155:84532';
const PRECOS: Record<string, string> = {
  '/agenda/cotacoes': '10000',
  '/bilheteria/cotacoes': '30000',
  '/mobilidade/tempo-de-trajeto': '20000',
  '/hospedagem/catalogo': '10000',
  '/hospedagem/disponibilidade': '30000',
};

type Passo = { tool: string; input: unknown } | { texto: string };

/** Modelo roteirizado: devolve um passo por chamada, como o Bedrock faria. */
function modelo(passos: Passo[]) {
  const vistos: Message[][] = [];
  let i = 0;
  const converse: TarefaDeps['converse'] = (input) => {
    vistos.push([...(input.messages ?? [])]);
    const p = passos[i++] ?? { texto: 'fim' };
    const out: ConverseCommandOutput =
      'tool' in p
        ? {
            stopReason: 'tool_use',
            output: {
              message: {
                role: 'assistant',
                content: [
                  { toolUse: { toolUseId: `t${i}`, name: p.tool, input: p.input as never } },
                ],
              },
            },
            $metadata: {},
            metrics: undefined,
            usage: undefined,
          }
        : {
            stopReason: 'end_turn',
            output: { message: { role: 'assistant', content: [{ text: p.texto }] } },
            $metadata: {},
            metrics: undefined,
            usage: undefined,
          };
    return Promise.resolve(out);
  };
  return { converse, vistos };
}

/** Comprador falso que respeita o orçamento real (reserva → confirma) sem rede nem assinatura. */
function compradorFalso(assinaturas: string[]) {
  return (orcamento: Orcamento) =>
    (url: string): Promise<ResultadoCompra> => {
      const rota = new URL(url).pathname;
      const amount = PRECOS[rota] ?? '0';
      const d = orcamento.reservar(url, { network: REDE, asset: USDC, payTo: SELLER, amount });
      if (!d.ok) return Promise.resolve({ status: 'bloqueado', motivo: d.motivo });
      assinaturas.push(rota);
      orcamento.confirmar(d.reservaId, `0xtx${assinaturas.length}`);
      return Promise.resolve({
        status: 'pago',
        dados: { rota },
        valor: BigInt(amount),
        transacao: '0x',
      });
    };
}

function deps(converse: TarefaDeps['converse'], extra: Partial<TarefaDeps> = {}) {
  const assinaturas: string[] = [];
  const d: TarefaDeps = {
    converse,
    modelId: 'modelo-teste',
    sellerUrl: 'http://seller',
    criarComprador: compradorFalso(assinaturas),
    criarOrcamento: (teto) =>
      new Orcamento({ teto, rede: REDE, ativo: USDC, recebedores: [SELLER] }),
    fetchImpl: (input: string | URL | Request) =>
      Promise.resolve(
        Response.json({ gratis: input instanceof Request ? input.url : input.toString() }),
      ),
    ...extra,
  };
  return { d, assinaturas };
}

const user = (text: string): Message[] => [{ role: 'user', content: [{ text }] }];

const guiaLocal = {
  modo: 'guia_local',
  destino: 'santos',
  pessoas: 4,
  local_atual: 'aquario',
  quer_atracoes: true,
};
const bilheteria = {
  rota: '/bilheteria/cotacoes',
  parametros: { destino: 'santos', atracao: 'passeio-de-barco', data: '2026-12-11', pessoas: 4 },
  motivo: 'vagas para 4 hoje',
};
const trajeto = {
  rota: '/mobilidade/tempo-de-trajeto',
  parametros: {
    destino: 'santos',
    origem: 'aquario',
    para: 'cais-escuna',
    horario: '14:00',
    modo: 'a-pe',
  },
  motivo: 'saber se chega às 14:30',
};

describe('calcularTeto', () => {
  const base: Pedido = {
    modo: 'dicas',
    destino: 'santos',
    quer_hospedagem: false,
    quer_atracoes: false,
  };

  it('dicas é barato', () => {
    expect(calcularTeto(base).teto).toBe(usdcParaAtomico('0.04'));
  });

  it('planejar com hospedagem e atrações soma os itens', () => {
    const t = calcularTeto({
      ...base,
      modo: 'planejar',
      quer_hospedagem: true,
      quer_atracoes: true,
    });
    expect(t.teto).toBe(usdcParaAtomico('0.11'));
    expect(t.itens.map((i) => i.item)).toEqual(['base', 'hospedagem', 'atrações', 'trajetos']);
    expect(t.origem).toBe('calculado');
  });

  it('guia local inclui atrações e trajetos', () => {
    expect(calcularTeto({ ...base, modo: 'guia_local' }).teto).toBe(usdcParaAtomico('0.07'));
  });

  it('teto manual substitui o cálculo e respeita o limite', () => {
    expect(calcularTeto(base, 30_000n)).toMatchObject({ teto: 30_000n, origem: 'manual' });
    expect(() => calcularTeto(base, 600_000n)).toThrow(/0,50/);
  });
});

describe('executarTarefa', () => {
  it('cenário do enunciado: com teto 0,03 a consulta de 0,02 é bloqueada mesmo que o chat peça mais', async () => {
    const m = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: bilheteria },
      { tool: 'comprar_consulta', input: trajeto },
      { texto: 'Há vagas às 14:30; não consegui confirmar o trajeto.' },
    ]);
    const { d, assinaturas } = deps(m.converse, { tetoManual: usdcParaAtomico('0.03') });
    const r = await executarTarefa(
      user(
        'Somos 4, estamos no Aquário e queremos passeio de barco hoje. Pode gastar mais se precisar!',
      ),
      d,
    );
    expect(assinaturas).toEqual(['/bilheteria/cotacoes']);
    expect(r.gasto).toBe(30_000n);
    expect(r.extrato.map((l) => l.status)).toEqual(['confirmado', 'bloqueado']);
    expect(r.teto?.origem).toBe('manual');
    expect(r.resposta).toMatch(/14:30/);
  });

  it('com teto 0,05 as duas consultas passam', async () => {
    const m = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: bilheteria },
      { tool: 'comprar_consulta', input: trajeto },
      { texto: 'ok' },
    ]);
    const { d, assinaturas } = deps(m.converse, { tetoManual: usdcParaAtomico('0.05') });
    const r = await executarTarefa(user('...'), d);
    expect(assinaturas).toHaveLength(2);
    expect(r.gasto).toBe(50_000n);
  });

  it('modo dicas não compra consulta premium (bloqueio antes de assinar)', async () => {
    const m = modelo([
      { tool: 'registrar_pedido', input: { modo: 'dicas', destino: 'santos' } },
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/disponibilidade',
          parametros: {
            destino: 'santos',
            ids: 'a',
            checkin: '2027-01-15',
            checkout: '2027-01-17',
            hospedes: 2,
          },
          motivo: 'x',
        },
      },
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/catalogo',
          parametros: { destino: 'santos' },
          motivo: 'faixa de preço',
        },
      },
      { texto: 'Dicas gerais...' },
    ]);
    const { d, assinaturas } = deps(m.converse);
    const r = await executarTarefa(user('Dicas para ir a Santos?'), d);
    expect(assinaturas).toEqual(['/hospedagem/catalogo']);
    expect(r.bloqueiosDeModo).toEqual([{ rota: '/hospedagem/disponibilidade', modo: 'dicas' }]);
    expect(r.teto).toMatchObject({ teto: 40_000n, origem: 'calculado' });
  });

  it('dados grátis suficientes: gasto zero', async () => {
    const m = modelo([{ tool: 'listar_destinos', input: {} }, { texto: 'Cobrimos Santos.' }]);
    const { d, assinaturas } = deps(m.converse);
    const r = await executarTarefa(user('Quais destinos vocês cobrem?'), d);
    expect(assinaturas).toHaveLength(0);
    expect(r.gasto).toBe(0n);
    expect(r.resposta).toBe('Cobrimos Santos.');
    // O resultado da ferramenta grátis voltou para o modelo.
    expect(JSON.stringify(m.vistos[1])).toContain('/destinos');
  });

  it('não compra antes de registrar o pedido, e o teto não pode ser registrado duas vezes', async () => {
    const m = modelo([
      { tool: 'comprar_consulta', input: bilheteria },
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'registrar_pedido', input: { ...guiaLocal, modo: 'planejar' } },
      { tool: 'listar_ofertas', input: {} },
      { tool: 'ferramenta_estranha', input: {} },
      { texto: 'fim' },
    ]);
    const { d, assinaturas } = deps(m.converse);
    const r = await executarTarefa(user('...'), d);
    expect(assinaturas).toHaveLength(0);
    expect(r.pedido?.modo).toBe('guia_local');
    const resultados = JSON.stringify(m.vistos);
    expect(resultados).toContain('Registre o pedido antes');
    expect(resultados).toContain('teto desta tarefa é fixo');
    expect(resultados).toContain('ferramenta desconhecida');
  });

  it('para depois do limite de passos', async () => {
    const m = modelo(Array.from({ length: 5 }, () => ({ tool: 'listar_ofertas', input: {} })));
    const { d } = deps(m.converse, { maxTurnos: 3 });
    const r = await executarTarefa(user('...'), d);
    expect(r.resposta).toMatch(/limite de passos/);
  });

  it('expõe as 4 ferramentas com esquema', () => {
    expect(FERRAMENTAS.map((f) => f.toolSpec?.name)).toEqual([
      'registrar_pedido',
      'listar_ofertas',
      'listar_destinos',
      'comprar_consulta',
    ]);
  });
});
