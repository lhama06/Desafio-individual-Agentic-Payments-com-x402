import { describe, expect, it } from 'vitest';
import { lerConfig } from '../src/lib/config';
import { lerEventos, saldoNaoUsado } from '../src/lib/eventos';
import { montarFichas, ordenarPelaResposta } from '../src/lib/fichas';

const enc = new TextEncoder();
async function* partes(...s: string[]) {
  await Promise.resolve();
  for (const p of s) yield enc.encode(p);
}

describe('config', () => {
  const ok = {
    apiUrl: 'https://abc.execute-api.us-east-1.amazonaws.com/v1/',
    sellerUrl: 'https://def.execute-api.us-east-1.amazonaws.com/v1',
    userPoolId: 'us-east-1_ABC',
    userPoolClientId: 'cliente',
    region: 'us-east-1',
  };
  it('aceita a configuração do deploy e tira a barra final', () => {
    expect(lerConfig(ok).apiUrl).toBe('https://abc.execute-api.us-east-1.amazonaws.com/v1');
  });
  it('recusa http, outra região ou campos ausentes', () => {
    expect(() => lerConfig({ ...ok, apiUrl: 'http://x' })).toThrow();
    expect(() => lerConfig({ ...ok, region: 'sa-east-1' })).toThrow();
    expect(() => lerConfig({ ...ok, userPoolClientId: '' })).toThrow();
    expect(() => lerConfig(null)).toThrow();
  });
});

describe('eventos', () => {
  it('lê NDJSON quebrado entre partes e ignora tipos desconhecidos ou linhas ruins', async () => {
    const tipos: string[] = [];
    for await (const e of lerEventos(
      partes(
        '{"type":"status","message":"a"}\n{"type":"res',
        'posta","text":"oi"}\nxx\n{"type":"outro"}\n{"type":"recibo","gastoUsdc":"0","lancamentos":[],"bloqueiosDeModo":[]}',
      ),
    )) {
      tipos.push(e.type);
    }
    expect(tipos).toEqual(['status', 'resposta', 'recibo']);
  });
  it('calcula o saldo não usado sem float', () => {
    expect(saldoNaoUsado('0.07', '0.03')).toBe('0.04');
    expect(saldoNaoUsado('0.05', '0.06')).toBe('0.00');
    expect(saldoNaoUsado('0.5', '0.01')).toBe('0.49');
  });
});

describe('fichas', () => {
  const disp = {
    hospedagens: [
      {
        id: 'stos-chale',
        encontrado: true,
        nome: 'Chalé Mar Azul',
        tipo: 'chale',
        disponivel: true,
        datas: { noites: 3 },
        preco: { total: 1500, diaria_media: 480, taxas: 60 },
        localizacao: { objetivo: 'Praia do Gonzaga', distancia_objetivo_m: 450 },
        estrutura: {
          quartos: 2,
          banheiros: 1,
          camas: [{ tipo: 'casal', qtd: 2 }],
          cozinha: { tipo: 'completa' },
          comodidades: ['wifi'],
        },
        avaliacoes: { nota: 4.6, total: 120, destaques: ['Muito limpo'] },
        condicoes: { checkin: '14:00', checkout: '11:00', cancelamento: 'Grátis' },
        fotos: [{ url: 'https://cdn/x.svg', legenda: 'Fachada' }],
        fonte: { url: '/fontes/stos-chale' },
      },
      { id: 'nao', encontrado: false },
    ],
  };

  it('uma ficha por hospedagem encontrada, com estrutura, fotos e link da fonte', () => {
    const [f, ...resto] = montarFichas(
      [{ rota: '/hospedagem/disponibilidade', dados: disp }],
      'https://seller/v1',
    );
    expect(resto).toHaveLength(0);
    expect(f).toMatchObject({
      tipo: 'hospedagem',
      completa: true,
      precoTotal: 1500,
      noites: 3,
      distancia: { objetivo: 'Praia do Gonzaga', metros: 450, linhaReta: false },
      estrutura: { quartos: 2, camas: ['2 de casal'], cozinha: 'completa' },
      fonteUrl: 'https://seller/v1/fontes/stos-chale',
    });
  });

  it('catálogo vira ficha resumida; agenda, bilheteria e trajeto viram fichas simples', () => {
    const fichas = montarFichas(
      [
        {
          rota: '/hospedagem/catalogo',
          dados: {
            hospedagens: [
              {
                id: 'h',
                nome: 'Hotel',
                diaria_media: 300,
                foto_capa: { url: 'https://cdn/c.svg', legenda: 'Fachada' },
                localizacao: {
                  objetivo: 'Praia',
                  distancia_objetivo_m: 1200,
                  distancia_tipo: 'linha-reta',
                },
              },
            ],
          },
        },
        {
          rota: '/agenda/cotacoes',
          dados: {
            atracao: { nome: 'Escuna' },
            dias: [{ data: '2026-12-14', preco_referencia_pessoa: 80, sessoes: ['10:00'] }],
          },
        },
        {
          rota: '/bilheteria/cotacoes',
          dados: {
            atracao: { nome: 'Escuna' },
            data: '2026-12-14',
            sessoes: [{ horario: '10:00', status: 'aberta', vagas: 5, preco_total_grupo: 320 }],
          },
        },
        {
          rota: '/mobilidade/tempo-de-trajeto',
          dados: {
            origem: { nome: 'A' },
            para: { nome: 'B' },
            modo: 'a-pe',
            duracao_min: 12,
            distancia_km: 1,
            horario_pico: true,
          },
        },
        { rota: '/desconhecida', dados: {} },
      ],
      'https://seller',
    );
    expect(fichas.map((f) => f.tipo)).toEqual(['hospedagem', 'atracao', 'atracao', 'trajeto']);
    expect(fichas[0]).toMatchObject({
      completa: false,
      diaria: 300,
      distancia: { linhaReta: true },
    });
    expect(fichas[3]).toMatchObject({ titulo: 'A → B' });
  });
});

describe('fichas sem repetição', () => {
  it('hospedagem consultada no catálogo e na disponibilidade aparece uma vez, completa e primeiro', () => {
    const h = { id: 'h1', nome: 'Chalé', tipo: 'chale', encontrado: true };
    const fichas = montarFichas(
      [
        {
          rota: '/hospedagem/catalogo',
          dados: { hospedagens: [h, { ...h, id: 'h2', nome: 'Hotel' }] },
        },
        {
          rota: '/hospedagem/disponibilidade',
          dados: { hospedagens: [{ ...h, disponivel: true }] },
        },
      ],
      'https://seller',
    );
    expect(fichas.map((f) => f.chave)).toEqual(['disp-h1', 'cat-h2']);
  });
});

describe('ordem das fichas', () => {
  it('segue a ordem em que a resposta cita as hospedagens', () => {
    const dados = {
      hospedagens: ['Boqueirão Vista', 'Centro Histórico', 'Chalé José Menino'].map((nome, i) => ({
        id: `h${String(i)}`,
        nome,
        tipo: 'chale',
        encontrado: true,
      })),
    };
    const fichas = montarFichas([{ rota: '/hospedagem/disponibilidade', dados }], 'https://s');
    const ordem = ordenarPelaResposta(
      fichas,
      'Recomendo o Chalé José Menino; depois o Boqueirão Vista.',
    );
    expect(ordem.map((f) => (f.tipo === 'hospedagem' ? f.nome : ''))).toEqual([
      'Chalé José Menino',
      'Boqueirão Vista',
      'Centro Histórico',
    ]);
  });
});
