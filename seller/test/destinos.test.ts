import { describe, expect, it } from 'vitest';
import { DESTINOS } from '../src/data/destinos.js';
import { catalogoHospedagem, listarHospedagens } from '../src/data/hospedagens.js';
import { agendaCotacoes, tempoDeTrajeto } from '../src/data/servicos.js';

const AGORA = new Date('2026-12-15T12:00:00Z');

describe('destinos de vitrine', () => {
  it('cobre praia, serra e neve, com clima e estilos para a descoberta', () => {
    expect(DESTINOS.map((d) => d.id)).toEqual([
      'santos',
      'florianopolis',
      'rio-de-janeiro',
      'campos-do-jordao',
      'gramado',
      'bariloche',
    ]);
    const bariloche = DESTINOS.find((d) => d.id === 'bariloche');
    expect(bariloche).toMatchObject({ pais: 'AR', moeda: 'BRL', moedaLocal: 'ARS' });
    expect(bariloche?.estilos).toContain('neve');
    expect(bariloche?.clima).toMatch(/junho a setembro/);
    expect(DESTINOS.find((d) => d.id === 'gramado')?.clima).toMatch(/rara/);
  });

  it('cada destino tem hospedagens, atrações com pontos válidos e trajetos', () => {
    for (const d of DESTINOS) {
      expect(listarHospedagens(d).length).toBeGreaterThanOrEqual(4);
      expect(catalogoHospedagem({ destino: d }, AGORA, '').hospedagens.length).toBeGreaterThan(0);
      for (const a of d.atracoes) {
        expect(d.pontos.map((p) => p.id)).toContain(a.pontoId);
        const ag = agendaCotacoes(
          { destino: d, atracao: a, dataInicio: '2027-01-10', dias: 2 },
          AGORA,
        );
        expect(JSON.stringify(ag)).toContain(a.nome);
      }
      const [origem, para] = d.pontos;
      if (!origem || !para) throw new Error('pontos');
      expect(
        tempoDeTrajeto({ destino: d, origem, para, horario: '10:00', modo: 'carro' }),
      ).toBeDefined();
    }
  });
});
