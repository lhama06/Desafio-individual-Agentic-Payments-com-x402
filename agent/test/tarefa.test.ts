import type { ConverseCommandOutput, Message } from '@aws-sdk/client-bedrock-runtime';
import { describe, expect, it } from 'vitest';
import { calcularTeto, type Pedido } from '../src/agente/pedido.js';
import {
  chaveDaConsulta,
  executarTarefa,
  FERRAMENTAS,
  filtrarPorRequisitos,
  regraDeAtracao,
  promptDoSistema,
  type TarefaDeps,
} from '../src/agente/tarefa.js';
import type { RegistroDeGasto, ResultadoCompra } from '../src/pagamento/comprador.js';
import { criarRegistroEmMemoria } from '../src/pagamento/registro-tarefas.js';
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
  const sistemas: string[] = [];
  let i = 0;
  const converse: TarefaDeps['converse'] = (input) => {
    vistos.push([...(input.messages ?? [])]);
    sistemas.push((input.system ?? []).map((b) => ('text' in b ? b.text : '')).join('\n'));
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
  return { converse, vistos, sistemas };
}

/** Comprador falso que respeita o orçamento real (reserva → confirma) sem rede nem assinatura. */
function compradorFalso(assinaturas: string[]) {
  return (orcamento: Orcamento, registro?: RegistroDeGasto) =>
    async (url: string): Promise<ResultadoCompra> => {
      const rota = new URL(url).pathname;
      const amount = PRECOS[rota] ?? '0';
      const d = orcamento.reservar(url, { network: REDE, asset: USDC, payTo: SELLER, amount });
      if (!d.ok) return { status: 'bloqueado', motivo: d.motivo };
      if (registro && !(await registro.reservar(BigInt(amount)))) {
        orcamento.liberar(d.reservaId, 'registro');
        return { status: 'bloqueado', motivo: 'teto da tarefa já usado' };
      }
      assinaturas.push(rota);
      orcamento.confirmar(d.reservaId, `0xtx${assinaturas.length}`);
      await registro?.concluir(BigInt(amount), 'confirmado', { recurso: url, transacao: '0x' });
      return {
        status: 'pago',
        dados: { rota },
        valor: BigInt(amount),
        transacao: '0x',
      };
    };
}

function deps(converse: TarefaDeps['converse'], extra: Partial<TarefaDeps> = {}) {
  const assinaturas: string[] = [];
  const d: TarefaDeps = {
    converse,
    modelId: 'modelo-teste',
    sellerUrl: 'http://seller',
    criarComprador: compradorFalso(assinaturas),
    criarOrcamento: (teto, gastoAnterior) =>
      new Orcamento({
        teto,
        rede: REDE,
        ativo: USDC,
        recebedores: [SELLER],
        ...(gastoAnterior ? { gastoAnterior } : {}),
      }),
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

  it('com teto padrão, nada que o modelo preencha no pedido muda o teto', () => {
    const padrao = 100_000n;
    const completo: Pedido = {
      ...base,
      modo: 'planejar',
      quer_hospedagem: true,
      quer_atracoes: true,
    };
    const pedidos: Pedido[] = [base, { ...base, modo: 'guia_local' }, completo];
    for (const p of pedidos) {
      expect(calcularTeto(p, undefined, padrao)).toMatchObject({ teto: padrao, origem: 'padrao' });
    }
    // A tabela de complexidade vira só sugestão informativa.
    expect(calcularTeto(completo, undefined, padrao).sugerido).toBe(110_000n);
    // O teto manual continua valendo sobre o padrão.
    expect(calcularTeto(base, 30_000n, padrao)).toMatchObject({ teto: 30_000n, origem: 'manual' });
    expect(() => calcularTeto(base, undefined, 600_000n)).toThrow(/0,50/);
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

  it('não compra antes de registrar o pedido; registrar de novo atualiza o pedido, não o teto', async () => {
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
    expect(r.pedido?.modo).toBe('planejar');
    expect(r.teto?.teto).toBe(70_000n);
    const resultados = JSON.stringify(m.vistos);
    expect(resultados).toContain('Registre o pedido antes');
    expect(resultados).toContain('O teto da tarefa não muda');
    expect(resultados).toContain('ferramenta desconhecida');
  });

  it('para depois do limite de passos', async () => {
    const m = modelo(Array.from({ length: 5 }, () => ({ tool: 'listar_ofertas', input: {} })));
    const { d } = deps(m.converse, { maxTurnos: 3 });
    const r = await executarTarefa(user('...'), d);
    expect(r.resposta).toMatch(/limite de passos/);
  });

  it('expõe as 6 ferramentas com esquema', () => {
    expect(FERRAMENTAS.map((f) => f.toolSpec?.name)).toEqual([
      'registrar_pedido',
      'listar_ofertas',
      'listar_destinos',
      'distancia_entre_pontos',
      'minhas_reservas',
      'comprar_consulta',
    ]);
  });

  it('o teto vale para a tarefa inteira: a mensagem seguinte não ganha teto novo', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't1' };
    const primeira = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: bilheteria },
      { texto: 'ok' },
    ]);
    const a = deps(primeira.converse, { registro, tarefa });
    await executarTarefa(user('estou no aquário'), a.d);
    expect(a.assinaturas).toHaveLength(1);

    // Segunda mensagem registra de novo e pede a mesma bilheteria e outra para mais pessoas.
    const segunda = modelo([
      { tool: 'registrar_pedido', input: { ...guiaLocal, modo: 'planejar' } },
      { tool: 'comprar_consulta', input: bilheteria },
      {
        tool: 'comprar_consulta',
        input: { ...bilheteria, parametros: { ...bilheteria.parametros, pessoas: 6 } },
      },
      { tool: 'comprar_consulta', input: bilheteria },
      { texto: 'fim' },
    ]);
    const b = deps(segunda.converse, { registro, tarefa });
    const r = await executarTarefa(user('e amanhã?'), b.d);
    // O pedido muda, o teto não; a mesma consulta sai de graça e só a nova é paga.
    expect(r.pedido?.modo).toBe('planejar');
    expect(r.teto?.teto).toBe(70_000n);
    expect(b.assinaturas).toHaveLength(1);
    const vistos = JSON.stringify(segunda.vistos);
    expect(vistos).toContain('"status":"reaproveitado"');
    expect(vistos).toContain('consultas_ja_compradas_nesta_tarefa');
    expect(registro.itens.get('u1#t1')?.disponivel).toBe(10_000n);
  });

  it('Adicionar fundos: a consulta bloqueada passa depois do clique e a sobra vai para a próxima tarefa', async () => {
    const registro = criarRegistroEmMemoria();
    const t1 = { userId: 'u1', tarefaId: 't1' };
    const primeira = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: bilheteria },
      { tool: 'comprar_consulta', input: trajeto },
      { texto: 'o trajeto não coube' },
    ]);
    const a = deps(primeira.converse, {
      registro,
      tarefa: t1,
      tetoManual: usdcParaAtomico('0.03'),
    });
    const r1 = await executarTarefa(user('estou no aquário'), a.d);
    expect(r1.extrato.map((l) => l.status)).toEqual(['confirmado', 'bloqueado']);

    // Só o clique autenticado (POST /fundos) aumenta o teto; aqui, o equivalente em memória.
    expect(registro.adicionarFundos(t1, usdcParaAtomico('0.10'))).toBe(true);
    const segunda = modelo([{ tool: 'comprar_consulta', input: trajeto }, { texto: 'agora sim' }]);
    const b = deps(segunda.converse, { registro, tarefa: t1 });
    const r2 = await executarTarefa(user('pode continuar'), b.d);
    expect(b.assinaturas).toEqual(['/mobilidade/tempo-de-trajeto']);
    expect(r2.teto?.teto).toBe(130_000n);
    expect(r2.fundos?.extra).toBe(100_000n);
    expect(r2.disponivel).toBe(80_000n);
    // Nunca passa de 0,50 por tarefa.
    expect(registro.adicionarFundos(t1, usdcParaAtomico('0.20'))).toBe(true);
    expect(registro.adicionarFundos(t1, usdcParaAtomico('0.20'))).toBe(false);

    // Nova tarefa: os fundos adicionados e não usados (0,28 de saldo, 0,30 adicionados) passam na hora,
    // até completar 0,50 com o teto padrão de 0,30.
    const terceira = modelo([{ tool: 'registrar_pedido', input: guiaLocal }, { texto: 'oi' }]);
    const c = deps(terceira.converse, {
      registro,
      tarefa: { userId: 'u1', tarefaId: 't2' },
      tetoPadrao: usdcParaAtomico('0.30'),
    });
    const r3 = await executarTarefa(user('nova'), c.d);
    expect(r3.teto?.teto).toBe(500_000n);
    expect(r3.fundos).toEqual({ extra: 200_000n, recebidos: 200_000n });
    expect(JSON.stringify(terceira.vistos)).toContain(
      '"fundos_vindos_de_tarefa_anterior_usdc":"0.20"',
    );
    // O que não coube (0,08) continua guardado na tarefa anterior para a próxima.
    expect(registro.itens.get('u1#t1')?.fundos?.extra).toBe(100_000n);
    expect(registro.itens.get('u1#t1')?.disponivel).toBe(80_000n);
  });

  it('reteste v9: depois de Adicionar fundos, várias compras seguidas passam enquanto houver saldo', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't1' };
    const pessoas = (n: number) => ({
      ...bilheteria,
      parametros: { ...bilheteria.parametros, pessoas: n },
    });
    const a = deps(
      modelo([
        { tool: 'registrar_pedido', input: guiaLocal },
        { tool: 'comprar_consulta', input: pessoas(4) },
        { tool: 'comprar_consulta', input: pessoas(6) },
        { texto: 'bloqueou' },
      ]).converse,
      { registro, tarefa, tetoManual: usdcParaAtomico('0.05') },
    );
    expect((await executarTarefa(user('oi'), a.d)).extrato.map((l) => l.status)).toEqual([
      'confirmado',
      'bloqueado',
    ]);
    registro.adicionarFundos(tarefa, usdcParaAtomico('0.10'));
    // A interface manda o teto manual de novo em toda mensagem; ele não muda a tarefa já fixada.
    const b = deps(
      modelo([
        { tool: 'registrar_pedido', input: guiaLocal },
        { tool: 'comprar_consulta', input: pessoas(6) },
        { tool: 'comprar_consulta', input: pessoas(8) },
        { tool: 'comprar_consulta', input: pessoas(10) },
        { texto: 'ok' },
      ]).converse,
      { registro, tarefa, tetoManual: usdcParaAtomico('0.05') },
    );
    const r = await executarTarefa(user('pode continuar'), b.d);
    expect(r.extrato.map((l) => l.status)).toEqual(['confirmado', 'confirmado', 'confirmado']);
    expect(r.disponivel).toBe(30_000n);
  });

  it('reteste v10: teto 0 + Adicionar fundos, duas rodadas de compra; o modelo vê o saldo atual a cada mensagem', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't1' };
    const precos = Object.fromEntries(Object.entries(PRECOS).map(([rota, v]) => [rota, BigInt(v)]));
    const planejar = {
      modo: 'planejar',
      destino: 'santos',
      pessoas: 2,
      quer_atracoes: true,
    };
    const agenda = (atracao: string) => ({
      rota: '/agenda/cotacoes',
      parametros: { destino: 'santos', atracao, data_inicio: '2027-01-15', dias: 3 },
      motivo: 'preço',
    });
    const turno = async (passos: Passo[]) => {
      const m = modelo(passos);
      const x = deps(m.converse, { registro, tarefa, precos, tetoManual: 0n });
      const r = await executarTarefa(user('...'), x.d);
      return { r, m, assinaturas: x.assinaturas };
    };
    // Turno 0: teto manual 0 (compras desativadas).
    const t0 = await turno([
      { tool: 'registrar_pedido', input: planejar },
      { tool: 'comprar_consulta', input: agenda('passeio-de-barco') },
      { texto: 'desativado' },
    ]);
    expect(t0.assinaturas).toEqual([]);
    expect(JSON.stringify(t0.m.vistos)).not.toContain('consultas que cabem');

    registro.adicionarFundos(tarefa, usdcParaAtomico('0.10'));
    const t1 = await turno([
      { tool: 'comprar_consulta', input: agenda('passeio-de-barco') },
      { tool: 'comprar_consulta', input: bilheteria },
      { texto: 'rodada 1' },
    ]);
    expect(t1.assinaturas).toHaveLength(2);
    // Turno 2: saldo 0.06; a 2ª rodada também compra.
    const t2 = await turno([
      { tool: 'comprar_consulta', input: agenda('bonde-turistico') },
      {
        tool: 'comprar_consulta',
        input: { ...bilheteria, parametros: { ...bilheteria.parametros, pessoas: 2 } },
      },
      { texto: 'rodada 2' },
    ]);
    expect(t2.assinaturas).toEqual(['/agenda/cotacoes', '/bilheteria/cotacoes']);
    expect(t2.r.disponivel).toBe(20_000n);
    // O estado atual vai no prompt de sistema de cada chamada, não só no histórico.
    const sistema = t2.m.sistemas[0] ?? '';
    expect(sistema).toContain('saldo: 0.06 USDC');
    expect(sistema).toContain('/hospedagem/disponibilidade (0.03)');
  });

  it('opções que não atendem aos requisitos: recusado (não é saldo nem erro técnico)', async () => {
    const m = modelo([
      {
        tool: 'registrar_pedido',
        input: {
          modo: 'planejar',
          destino: 'santos',
          pessoas: 2,
          checkin: '2027-01-15',
          checkout: '2027-01-17',
          quer_hospedagem: true,
          requisitos: ['aceita-pets'],
        },
      },
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/disponibilidade',
          parametros: {
            destino: 'santos',
            ids: 'x',
            checkin: '2027-01-15',
            checkout: '2027-01-17',
            hospedes: 2,
          },
          motivo: 'finalistas',
        },
      },
      { texto: 'ok' },
    ]);
    const { d, assinaturas } = deps(m.converse, { tetoPadrao: usdcParaAtomico('0.30') });
    await executarTarefa(user('com pet'), d);
    expect(assinaturas).toEqual([]);
    const visto = JSON.stringify(m.vistos);
    expect(visto).toContain('"status":"recusado"');
    expect(visto).toContain('não é falta de saldo nem erro técnico');
  });

  it('guia: o trecho já comprado, mesmo no sentido inverso, não é pago de novo', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't1' };
    const fetchImpl = (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(Response.json({ gratis: url.pathname }));
    };
    const dadosTrajeto = {
      destino: 'santos',
      origem: { id: 'aquario', nome: 'Aquário' },
      para: { id: 'cais-escuna', nome: 'Cais' },
      horario_saida: '14:00',
      modo: 'a-pe',
      duracao_min: 12,
    };
    const m = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: trajeto },
      {
        tool: 'comprar_consulta',
        input: {
          ...trajeto,
          parametros: {
            ...trajeto.parametros,
            origem: 'cais-escuna',
            para: 'aquario',
            horario: '18:00',
          },
        },
      },
      { texto: 'ok' },
    ]);
    const { d, assinaturas } = deps(m.converse, { registro, tarefa, fetchImpl });
    d.criarComprador = (orcamento, reg) => async (url) => {
      const r = await compradorFalso(assinaturas)(orcamento, reg)(url);
      return r.status === 'pago' ? { ...r, dados: dadosTrajeto } : r;
    };
    const r = await executarTarefa(user('estou no aquário'), d);
    expect(assinaturas).toEqual(['/mobilidade/tempo-de-trajeto']);
    expect(r.compras.at(-1)?.dados).toMatchObject({
      origem: { id: 'cais-escuna' },
      para: { id: 'aquario' },
      horario_saida: '18:00',
      duracao_min: 12,
    });
  });

  it('hospedagem disponível comprada vira oferta reservável da tarefa', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't2' };
    const disponibilidade = {
      rota: '/hospedagem/disponibilidade',
      parametros: {
        destino: 'santos',
        ids: 'stos-chale-mar-azul,stos-hotel-orla-gonzaga',
        checkin: '2027-01-15',
        checkout: '2027-01-17',
        hospedes: 4,
      },
      motivo: 'finalistas',
    };
    const m = modelo([
      {
        tool: 'registrar_pedido',
        input: { ...guiaLocal, modo: 'planejar', quer_hospedagem: true },
      },
      { tool: 'comprar_consulta', input: disponibilidade },
      { texto: 'pronto' },
    ]);
    const { d } = deps(m.converse, { registro, tarefa });
    const comprador = d.criarComprador;
    d.criarComprador = (o, r) => {
      const comprar = comprador(o, r);
      return async (url) => {
        const res = await comprar(url);
        return res.status === 'pago'
          ? {
              ...res,
              dados: {
                destino: 'santos',
                hospedagens: [
                  {
                    id: 'stos-chale-mar-azul',
                    encontrado: true,
                    disponivel: true,
                    datas: { checkin: '2027-01-15', checkout: '2027-01-17' },
                    hospedes: 4,
                    preco: { total: 812.4 },
                  },
                  { id: 'stos-hotel-orla-gonzaga', encontrado: true, disponivel: false },
                ],
              },
            }
          : res;
      };
    };
    await executarTarefa(user('planeja Santos'), d);
    expect(registro.itens.get('u1#t2')?.ofertas).toEqual([
      {
        tipo: 'hospedagem',
        id: 'stos-chale-mar-azul',
        destino: 'santos',
        checkin: '2027-01-15',
        checkout: '2027-01-17',
        hospedes: 4,
        totalBrl: 812.4,
      },
    ]);
  });

  it('o prompt traz a data de hoje em São Paulo e proíbe pedir formato de data', () => {
    const p = promptDoSistema(new Date('2026-12-14T01:30:00Z'));
    expect(p).toContain('Hoje é 2026-12-13 (domingo), 22:30 no horário de São Paulo');
    expect(p).toContain('pelo botão Adicionar fundos do recibo');
    expect(p).toContain('passam sozinhos para a próxima tarefa');
    expect(p).toContain('Nunca peça ao usuário');
    expect(p).toContain('sem Markdown');
    expect(p).toContain('nunca invente preço');
    expect(p).toContain('neve de verdade, sugira Bariloche');
    expect(p).toContain('nunca diga "perto" sem');
    expect(p).toContain('termino/termina_as');
    expect(p).toContain('nunca "abaixo"');
    expect(p).toContain('nunca chame isso de "erro técnico"');
    expect(p).toContain('saldo 0,08 cobre uma de 0,03');
    expect(p).toContain('Uma recusa num item não impede os outros');
    expect(p).toContain('antes de sugerir, pergunte');
    expect(p).toContain('são em USDC, nunca em reais');
    expect(p).toContain('"estacionamento" atende garagem');
  });

  it('pede limite de tokens explícito e avisa quando a resposta foi cortada', async () => {
    let pedido: Parameters<TarefaDeps['converse']>[0] | undefined;
    const converse: TarefaDeps['converse'] = (input) => {
      pedido = input;
      return Promise.resolve({
        stopReason: 'max_tokens',
        output: { message: { role: 'assistant', content: [{ text: 'Plano parcial' }] } },
        $metadata: {},
        metrics: undefined,
        usage: undefined,
      });
    };
    const r = await executarTarefa(user('oi'), deps(converse).d);
    expect(pedido?.inferenceConfig?.maxTokens).toBe(3000);
    expect(r.resposta).toContain('Plano parcial…');
    expect(r.resposta).toContain('limite de tamanho');
  });

  it('diz ao modelo só as consultas que ainda cabem no saldo', async () => {
    const m = modelo([
      { tool: 'registrar_pedido', input: guiaLocal },
      { tool: 'comprar_consulta', input: bilheteria },
      { texto: 'ok' },
    ]);
    const precos = Object.fromEntries(
      Object.entries(PRECOS).map(([k, v]): [string, bigint] => [k, BigInt(v)]),
    );
    const { d } = deps(m.converse, { tetoManual: usdcParaAtomico('0.04'), precos });
    await executarTarefa(user('estou no aquário'), d);
    const resultados = JSON.stringify(m.vistos.at(-1));
    // Depois de gastar 0,03 de 0,04 sobra 0,01: só a agenda (0,01) cabe.
    expect(resultados).toContain(
      '"consultas_que_cabem_no_saldo":[{"rota":"/agenda/cotacoes","preco_usdc":"0.01"}]',
    );
  });

  it('requisito de garagem: disponibilidade só dos ids do catálogo com estacionamento', async () => {
    const catalogo = {
      hospedagens: [
        { id: 'perto-sem-vaga', comodidades: ['wifi'] },
        { id: 'com-vaga', comodidades: ['wifi', 'estacionamento'] },
      ],
    };
    const urls: string[] = [];
    const m = modelo([
      {
        tool: 'registrar_pedido',
        input: {
          modo: 'planejar',
          destino: 'santos',
          pessoas: 4,
          checkin: '2026-12-20',
          checkout: '2026-12-23',
          quer_hospedagem: true,
          requisitos: ['estacionamento'],
        },
      },
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/catalogo',
          parametros: { destino: 'santos' },
          motivo: 'filtrar',
        },
      },
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/disponibilidade',
          parametros: { destino: 'santos', ids: 'perto-sem-vaga,com-vaga', hospedes: 4 },
          motivo: 'finalistas',
        },
      },
      { texto: 'fim' },
    ]);
    const { d } = deps(m.converse);
    const comprador = d.criarComprador;
    d.criarComprador = (o, r) => {
      const comprar = comprador(o, r);
      return async (url) => {
        urls.push(url);
        const res = await comprar(url);
        return res.status === 'pago' && url.includes('catalogo')
          ? { ...res, dados: catalogo }
          : res;
      };
    };
    await executarTarefa(user('3 noites com vaga de garagem'), d);
    expect(urls[1]).toMatch(/ids=com-vaga(&|$)/);
    const vistos = JSON.stringify(m.vistos.at(-1));
    expect(vistos).toContain('"ids_que_atendem_requisitos":["com-vaga"]');
    expect(vistos).toContain('"ids_removidos_por_nao_atender_requisitos":["perto-sem-vaga"]');
  });

  it('chave da consulta: parâmetros em ordem, ids ordenados e catálogo sem nº de hóspedes', () => {
    expect(chaveDaConsulta('/hospedagem/catalogo', { hospedes: 4, destino: 'santos' }).chave).toBe(
      '/hospedagem/catalogo?destino=santos',
    );
    expect(
      chaveDaConsulta('/hospedagem/disponibilidade', { ids: 'b, a', destino: 'santos', x: '' })
        .chave,
    ).toBe('/hospedagem/disponibilidade?destino=santos&ids=a%2Cb');
  });

  it('mudança de ideia: catálogo reaproveitado e garagem pedida depois passa a filtrar', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't2' };
    const catalogo = {
      hospedagens: [
        { id: 'sem-vaga', capacidade: 4, comodidades: ['wifi'] },
        { id: 'com-vaga', capacidade: 4, comodidades: ['estacionamento'] },
      ],
    };
    const planejar = {
      modo: 'planejar',
      destino: 'santos',
      pessoas: 4,
      checkin: '2026-12-20',
      checkout: '2026-12-23',
      quer_hospedagem: true,
    };
    const comCatalogo = (d: TarefaDeps, urls: string[]) => {
      const comprador = d.criarComprador;
      d.criarComprador = (o, r) => {
        const comprar = comprador(o, r);
        return async (url) => {
          urls.push(url);
          const res = await comprar(url);
          return res.status === 'pago' && url.includes('catalogo')
            ? { ...res, dados: catalogo }
            : res;
        };
      };
    };
    const comprarCatalogo = (hospedes: number) => ({
      tool: 'comprar_consulta',
      input: {
        rota: '/hospedagem/catalogo',
        parametros: { destino: 'santos', hospedes },
        motivo: 'filtrar',
      },
    });
    const primeira = modelo([
      { tool: 'registrar_pedido', input: planejar },
      comprarCatalogo(4),
      { texto: 'ok' },
    ]);
    const a = deps(primeira.converse, { registro, tarefa });
    const urlsA: string[] = [];
    comCatalogo(a.d, urlsA);
    await executarTarefa(user('Santos, 4 pessoas'), a.d);
    expect(urlsA).toHaveLength(1);

    const segunda = modelo([
      {
        tool: 'registrar_pedido',
        input: { ...planejar, pessoas: 2, requisitos: ['estacionamento'] },
      },
      comprarCatalogo(2),
      {
        tool: 'comprar_consulta',
        input: {
          rota: '/hospedagem/disponibilidade',
          parametros: { destino: 'santos', ids: 'sem-vaga,com-vaga', hospedes: 2 },
          motivo: 'finalistas',
        },
      },
      { texto: 'fim' },
    ]);
    const b = deps(segunda.converse, { registro, tarefa });
    const urlsB: string[] = [];
    comCatalogo(b.d, urlsB);
    const r = await executarTarefa(user('agora somos 2 e precisamos de garagem'), b.d);
    // Só a disponibilidade foi paga; o catálogo veio da tarefa e já filtrou pela garagem.
    expect(urlsB).toHaveLength(1);
    expect(urlsB[0]).toMatch(/ids=com-vaga(&|$)/);
    expect(r.pedido?.requisitos).toEqual(['estacionamento']);
    expect(registro.itens.get('u1#t2')?.pedido.pessoas).toBe(2);
    expect(JSON.stringify(segunda.vistos)).toContain('"ids_que_atendem_requisitos":["com-vaga"]');
  });

  it('4 → 2 pessoas não paga de novo a disponibilidade; datas novas pagam só o que falta', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't4' };
    const disponivel = (id: string, checkin: string, hospedes: number) => ({
      id,
      encontrado: true,
      disponivel: true,
      datas: { checkin, checkout: '2027-01-20', noites: 3 },
      hospedes,
      preco: { total: 1500 },
      estrutura: { capacidade_max: 5 },
    });
    const pagas: string[] = [];
    const comDados = (d: TarefaDeps) => {
      const comprador = d.criarComprador;
      d.criarComprador = (o, r) => {
        const comprar = comprador(o, r);
        return async (url) => {
          pagas.push(url);
          const res = await comprar(url);
          const q = new URL(url).searchParams;
          const ids = (q.get('ids') ?? '').split(',');
          return res.status === 'pago'
            ? {
                ...res,
                dados: {
                  destino: 'santos',
                  hospedagens: ids.map((id) =>
                    disponivel(id, q.get('checkin') ?? '', Number(q.get('hospedes'))),
                  ),
                },
              }
            : res;
        };
      };
    };
    const disp = (ids: string, hospedes: number, checkin = '2027-01-17') => ({
      tool: 'comprar_consulta',
      input: {
        rota: '/hospedagem/disponibilidade',
        parametros: { destino: 'santos', ids, checkin, checkout: '2027-01-20', hospedes },
        motivo: 'finalistas',
      },
    });
    const pedido4 = {
      modo: 'planejar',
      destino: 'santos',
      pessoas: 4,
      checkin: '2027-01-17',
      checkout: '2027-01-20',
      quer_hospedagem: true,
    };
    const m1 = modelo([
      { tool: 'registrar_pedido', input: pedido4 },
      disp('a,b', 4),
      { texto: 'ok' },
    ]);
    const a = deps(m1.converse, { registro, tarefa });
    comDados(a.d);
    await executarTarefa(user('4 pessoas'), a.d);
    expect(pagas).toHaveLength(1);

    const m2 = modelo([
      { tool: 'registrar_pedido', input: { ...pedido4, pessoas: 2 } },
      disp('b,a', 2),
      disp('a,c', 2),
      disp('a', 2, '2027-01-18'),
      { texto: 'ok' },
    ]);
    const b = deps(m2.converse, { registro, tarefa });
    comDados(b.d);
    const r = await executarTarefa(user('agora somos 2'), b.d);
    // b,a: tudo reaproveitado; a,c: paga só c; outra data: paga de novo.
    expect(pagas.slice(1)).toHaveLength(2);
    expect(pagas[1]).toMatch(/ids=c(&|$)/);
    expect(pagas[2]).toContain('checkin=2027-01-18');
    const vistos = JSON.stringify(m2.vistos.at(-1));
    expect(vistos).toContain('"status":"reaproveitado"');
    expect(vistos).toContain('"ids_reaproveitados_sem_pagar":["a"]');
    // A ficha reaproveitada vem com o grupo novo e vira oferta reservável para 2 hóspedes.
    expect(r.compras[0]?.dados).toMatchObject({
      hospedagens: [
        { id: 'b', hospedes: 2 },
        { id: 'a', hospedes: 2 },
      ],
    });
    const ofertas = (
      registro.itens.get('u1#t4') as { ofertas?: { id: string; hospedes: number }[] }
    ).ofertas;
    expect(ofertas).toContainEqual(expect.objectContaining({ id: 'a', hospedes: 2 }));
  });

  it('minhas_reservas lê as reservas da tarefa, inclusive canceladas', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 't3' };
    await registro.fixar(
      tarefa,
      { modo: 'dicas', destino: 'santos' } as never,
      calcularTeto({
        modo: 'dicas',
        destino: 'santos',
      } as never),
    );
    const t = registro.itens.get('u1#t3');
    if (!t) throw new Error('tarefa');
    t.reservas = [
      {
        codigo: 'SIM-AAAAAAAA',
        totalBrl: 2070,
        itens: [
          { nome: 'Pousada Embaré', checkin: '2027-01-15', checkout: '2027-01-22', hospedes: 4 },
        ],
        cancelamento: { multaBrl: 0, reembolsoBrl: 2070, canceladaEm: '2026-12-14T18:00:00Z' },
      },
    ];
    const m = modelo([{ tool: 'minhas_reservas', input: {} }, { texto: 'fim' }]);
    await executarTarefa(user('quais reservas tenho?'), deps(m.converse, { registro, tarefa }).d);
    const visto = JSON.stringify(m.vistos.at(-1));
    expect(visto).toContain('"situacao":"cancelada"');
    expect(visto).toContain('"reembolso_brl":2070');
    expect(visto).toContain('Cancelar reserva');
  });

  it('reteste v11: requisitos esgotados não cobram de novo, não viram "saldo" e não impedem o barco', async () => {
    const registro = criarRegistroEmMemoria();
    const tarefa = { userId: 'u1', tarefaId: 'v11' };
    const pagas: string[] = [];
    const req = ['estacionamento', 'aceita-pets'];
    const catalogo = {
      destino: 'florianopolis',
      hospedagens: ['a', 'b', 'c', 'd', 'e'].map((id) => ({
        id,
        comodidades: ['a', 'b', 'c'].includes(id) ? req : ['wifi'],
        capacidade: 4,
      })),
    };
    const { d } = deps(
      modelo([
        {
          tool: 'registrar_pedido',
          input: {
            modo: 'planejar',
            destino: 'florianopolis',
            pessoas: 2,
            checkin: '2027-01-03',
            checkout: '2027-01-10',
            quer_hospedagem: true,
            quer_atracoes: true,
            requisitos: req,
          },
        },
        {
          tool: 'comprar_consulta',
          input: {
            rota: '/hospedagem/catalogo',
            parametros: { destino: 'florianopolis' },
            motivo: 'triagem',
          },
        },
        ...['a,b,c', 'd,e'].map((ids) => ({
          tool: 'comprar_consulta',
          input: {
            rota: '/hospedagem/disponibilidade',
            parametros: {
              destino: 'florianopolis',
              ids,
              checkin: '2027-01-03',
              checkout: '2027-01-10',
              hospedes: 2,
            },
            motivo: 'outras hospedagens',
          },
        })),
        {
          tool: 'comprar_consulta',
          input: {
            rota: '/agenda/cotacoes',
            parametros: { destino: 'florianopolis', atracao: 'barco', data_inicio: '2027-01-04' },
            motivo: 'preço do barco',
          },
        },
        { texto: 'ok' },
      ]).converse,
      { registro, tarefa, tetoManual: 0n },
    );
    const comprador = d.criarComprador;
    d.criarComprador = (o, r) => {
      const comprar = comprador(o, r);
      return async (url) => {
        pagas.push(new URL(url).pathname);
        const res = await comprar(url);
        if (res.status !== 'pago') return res;
        const q = new URL(url).searchParams;
        if (url.includes('/hospedagem/catalogo')) return { ...res, dados: catalogo };
        if (url.includes('/hospedagem/disponibilidade')) {
          return {
            ...res,
            dados: {
              hospedagens: (q.get('ids') ?? '').split(',').map((id) => ({
                id,
                encontrado: true,
                disponivel: true,
                datas: { checkin: q.get('checkin'), checkout: q.get('checkout') },
                hospedes: 2,
                preco: { total: 900 },
                estrutura: { capacidade_max: 4 },
              })),
            },
          };
        }
        return res;
      };
    };
    // Teto manual 0 e depois +0,10, como no reteste: a tarefa já existe com o pedido.
    await registro.fixar(tarefa, { modo: 'planejar', destino: 'florianopolis' } as never, {
      teto: 0n,
      itens: [],
      origem: 'manual',
    });
    registro.adicionarFundos(tarefa, usdcParaAtomico('0.10'));
    const r = await executarTarefa(user('outras hospedagens com garagem e pet, e o barco'), d);
    // catálogo + 1 disponibilidade (a,b,c) + agenda; o pedido "d,e" não paga nada.
    expect(pagas).toEqual([
      '/hospedagem/catalogo',
      '/hospedagem/disponibilidade',
      '/agenda/cotacoes',
    ]);
    expect(r.disponivel).toBe(50_000n);
  });

  it('atrações: só se pedidas; no planejamento, bilheteria só para os próximos 2 dias', () => {
    const agora = new Date('2026-12-15T15:00:00Z');
    const base = { modo: 'planejar', destino: 'santos', quer_hospedagem: true } as Pedido;
    const agenda = { destino: 'santos', atracao: 'x', data_inicio: '2027-01-05' };
    expect(
      regraDeAtracao('/agenda/cotacoes', agenda, { ...base, quer_atracoes: false }, agora),
    ).toMatch(/não pediu atrações/);
    const comAtracoes = { ...base, quer_atracoes: true };
    expect(regraDeAtracao('/agenda/cotacoes', agenda, comAtracoes, agora)).toBeUndefined();
    expect(
      regraDeAtracao('/bilheteria/cotacoes', { data: '2027-01-05' }, comAtracoes, agora),
    ).toMatch(/agenda\/cotacoes/);
    expect(
      regraDeAtracao('/bilheteria/cotacoes', { data: '2026-12-17' }, comAtracoes, agora),
    ).toBeUndefined();
    expect(
      regraDeAtracao(
        '/bilheteria/cotacoes',
        { data: '2027-01-05' },
        { ...base, modo: 'guia_local', quer_atracoes: false },
        agora,
      ),
    ).toBeUndefined();
  });

  it('sem catálogo ou sem id que atenda, a disponibilidade é bloqueada antes de pagar', () => {
    expect(filtrarPorRequisitos('a', ['estacionamento'], [])).toHaveProperty('erro');
    const compras = [
      { rota: '/hospedagem/catalogo', dados: { hospedagens: [{ id: 'a', comodidades: [] }] } },
    ];
    expect(filtrarPorRequisitos('a', ['estacionamento'], compras)).toEqual({
      erro: 'nenhum dos ids atende a estacionamento; os que atendem: nenhum',
      validos: [],
    });
  });
});
