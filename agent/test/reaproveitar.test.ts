import { describe, expect, it } from 'vitest';
import {
  ajustarItem,
  derivarCatalogo,
  distanciaMetros,
  faixaDoHorario,
  itemReaproveitavel,
  itensDeDisponibilidade,
  linhaReta,
  pontosDoDestino,
  trajetoReaproveitavel,
} from '../src/agente/reaproveitar.js';

const praia = { id: 'praia', nome: 'Praia', lat: -23.968, lon: -46.332 };
const datas = { checkin: '2027-01-15', checkout: '2027-01-17' };

function item(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    encontrado: true,
    disponivel: true,
    datas: { ...datas, noites: 2 },
    hospedes: 4,
    preco: { total: 900 },
    estrutura: { capacidade_max: 5 },
    localizacao: { lat: -23.97, lon: -46.33 },
    ...extra,
  };
}

describe('reaproveitamento do catálogo', () => {
  it('filtra por capacidade e calcula a distância até o objetivo a partir das coordenadas', () => {
    const catalogo = {
      destino: 'santos',
      hospedagens: [
        { id: 'a', capacidade: 2, localizacao: { lat: -23.97, lon: -46.33 } },
        { id: 'b', capacidade: 6, localizacao: { lat: -23.98, lon: -46.31 } },
      ],
    };
    const d = derivarCatalogo(catalogo, { hospedes: 4, objetivo: praia }) as {
      hospedagens: { id: string; localizacao: Record<string, unknown> }[];
    };
    expect(d.hospedagens.map((h) => h.id)).toEqual(['b']);
    expect(d.hospedagens[0]?.localizacao).toMatchObject({
      objetivo: 'Praia',
      distancia_objetivo_m: distanciaMetros({ lat: -23.98, lon: -46.31 }, praia),
      distancia_tipo: 'linha-reta',
    });
    expect((derivarCatalogo(catalogo, {}) as { hospedagens: unknown[] }).hospedagens).toHaveLength(
      2,
    );
  });

  it('lê os pontos do destino no /destinos', () => {
    const destinos = { destinos: [{ id: 'santos', pontos: [praia, { id: 'x' }] }] };
    expect(pontosDoDestino(destinos, 'santos')).toEqual([praia]);
    expect(pontosDoDestino(destinos, 'rio')).toEqual([]);
    expect(pontosDoDestino(null, 'santos')).toEqual([]);
  });
});

describe('reaproveitamento da disponibilidade', () => {
  it('vale para as mesmas datas e um grupo que caiba; sem vagas vale para qualquer grupo', () => {
    expect(itemReaproveitavel(item('a'), { ...datas, hospedes: 2 })).toBe(true);
    expect(itemReaproveitavel(item('a'), { ...datas, hospedes: 6 })).toBe(false);
    expect(
      itemReaproveitavel(item('a'), { checkin: '2027-01-16', checkout: '2027-01-17', hospedes: 2 }),
    ).toBe(false);
    const semVagas = item('b', { disponivel: false, motivo_indisponivel: 'sem vagas nas datas' });
    expect(itemReaproveitavel(semVagas, { ...datas, hospedes: 1 })).toBe(true);
    const pequeno = item('c', {
      disponivel: false,
      motivo_indisponivel: 'capacidade menor que o grupo',
    });
    expect(itemReaproveitavel(pequeno, { ...datas, hospedes: 2 })).toBe(false);
  });

  it('ajusta o nº de hóspedes e a distância, e lê as compras da mais nova para a mais antiga', () => {
    const a = ajustarItem(item('a'), 2, praia);
    expect(a).toMatchObject({ hospedes: 2, preco: { total: 900 } });
    expect((a.localizacao as Record<string, unknown>).objetivo).toBe('Praia');
    const lista = itensDeDisponibilidade([
      { hospedagens: [item('a', { preco: { total: 1 } })] },
      { hospedagens: [item('a', { preco: { total: 2 } })] },
      { outra: true },
    ]);
    expect(lista.map((x) => (x.preco as { total: number }).total)).toEqual([2, 1]);
  });
});

describe('trajeto reaproveitado', () => {
  const comprado = {
    rota: '/mobilidade/tempo-de-trajeto',
    dados: {
      destino: 'florianopolis',
      origem: { id: 'joaquina', nome: 'Praia da Joaquina' },
      para: { id: 'centro', nome: 'Centro' },
      horario_saida: '10:00',
      modo: 'onibus',
      distancia_km: 18,
      duracao_min: 82,
      horario_pico: false,
    },
  };
  const pedido = { destino: 'florianopolis', origem: 'centro', para: 'joaquina', modo: 'onibus' };

  it('mesmo trecho no sentido inverso e na mesma faixa: não paga de novo', () => {
    const t = trajetoReaproveitavel([comprado], { ...pedido, horario: '14:30' });
    expect(t).toMatchObject({
      origem: { id: 'centro' },
      para: { id: 'joaquina' },
      horario_saida: '14:30',
      duracao_min: 82,
    });
  });

  it('outra faixa (pico), outro modo ou outro trecho: compra', () => {
    expect(trajetoReaproveitavel([comprado], { ...pedido, horario: '17:30' })).toBeUndefined();
    expect(
      trajetoReaproveitavel([comprado], { ...pedido, modo: 'carro', horario: '10:00' }),
    ).toBeUndefined();
    expect(
      trajetoReaproveitavel([comprado], { ...pedido, para: 'lagoa', horario: '10:00' }),
    ).toBeUndefined();
  });

  it('a pé, o horário não muda o tempo', () => {
    expect(faixaDoHorario('08:00', 'a-pe')).toBe(faixaDoHorario('12:00', 'a-pe'));
    expect(faixaDoHorario('08:00', 'carro')).toBe('pico');
    expect(faixaDoHorario('12:00', 'carro')).toBe('normal');
  });

  it('distância em linha reta pelos pontos grátis', () => {
    const destinos = {
      destinos: [
        {
          id: 'x',
          pontos: [
            { id: 'a', nome: 'A', lat: -27.6, lon: -48.5 },
            { id: 'b', nome: 'B', lat: -27.5, lon: -48.5 },
          ],
        },
      ],
    };
    expect(linhaReta(destinos, 'x', 'a', 'b')).toEqual({
      de: 'A',
      ate: 'B',
      distancia_linha_reta_km: 11.1,
    });
    expect(linhaReta(destinos, 'x', 'a', 'z')).toBeUndefined();
  });
});
