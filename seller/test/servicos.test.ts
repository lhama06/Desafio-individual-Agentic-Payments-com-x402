import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { findDestino } from '../src/data/destinos.js';
import {
  agendaCotacoes,
  bilheteriaCotacoes,
  localNow,
  somarMinutos,
  tempoDeTrajeto,
} from '../src/data/servicos.js';
import { catalogoHospedagem, disponibilidadeHospedagem } from '../src/data/hospedagens.js';
import { createRng, hashSeed } from '../src/rng.js';
import { AGORA } from './helpers.js';

const santos = findDestino('santos');
if (!santos) throw new Error('fixture');
const barco = santos.atracoes.find((a) => a.id === 'passeio-de-barco');
if (!barco) throw new Error('fixture');
const ponto = (id: string) => {
  const p = santos.pontos.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};

describe('rng', () => {
  it('é determinístico pela semente', () => {
    const a = createRng(hashSeed('x', 1));
    const b = createRng(hashSeed('x', 1));
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(hashSeed('x', 1)).not.toBe(hashSeed('x', 2));
  });
});

describe('localNow', () => {
  it('converte para o horário de Brasília', () => {
    expect(localNow(AGORA)).toEqual({ data: '2026-12-11', minutos: 13 * 60 });
  });
});

describe('agenda', () => {
  it('devolve um preço por dia e é estável', () => {
    const p = { destino: santos, atracao: barco, dataInicio: '2026-12-14', dias: 3 };
    const a = agendaCotacoes(p, AGORA);
    expect(a.dias.map((d) => d.data)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
    expect(agendaCotacoes(p, AGORA)).toEqual(a);
    expect(a.atualizado_em).toBe('2026-12-11T06:00:00-03:00');
  });

  it('fim de semana custa mais que dia útil, em média', () => {
    const a = agendaCotacoes(
      { destino: santos, atracao: barco, dataInicio: '2026-12-14', dias: 14 },
      AGORA,
    );
    const media = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    const dia = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
    const fds = a.dias
      .filter((d) => [0, 6].includes(dia(d.data)))
      .map((d) => d.preco_referencia_pessoa);
    const uteis = a.dias
      .filter((d) => ![0, 6].includes(dia(d.data)))
      .map((d) => d.preco_referencia_pessoa);
    expect(media(fds)).toBeGreaterThan(media(uteis));
  });
});

describe('bilheteria', () => {
  it('encerra sessões que já passaram hoje', () => {
    const b = bilheteriaCotacoes(
      { destino: santos, atracao: barco, data: '2026-12-11', pessoas: 4 },
      AGORA,
    );
    const porHora = Object.fromEntries(b.sessoes.map((s) => [s.horario, s]));
    expect(porHora['10:00']?.status).toBe('encerrada');
    expect(porHora['11:30']?.status).toBe('encerrada');
    expect(porHora['10:00']?.atende_grupo).toBe(false);
    expect(porHora['14:30']?.status).not.toBe('encerrada');
  });

  it('calcula o total do grupo e indica se atende', () => {
    const b = bilheteriaCotacoes(
      { destino: santos, atracao: barco, data: '2026-12-20', pessoas: 4 },
      AGORA,
    );
    for (const s of b.sessoes) {
      expect(s.preco_total_grupo).toBeCloseTo(s.preco_final_pessoa * 4, 2);
      expect(s.atende_grupo).toBe(s.vagas >= 4);
    }
  });

  it('datas passadas não vendem', () => {
    const b = bilheteriaCotacoes(
      { destino: santos, atracao: barco, data: '2026-12-01', pessoas: 1 },
      AGORA,
    );
    expect(b.sessoes.every((s) => s.status === 'encerrada')).toBe(true);
  });
});

describe('mobilidade', () => {
  it('a pé é mais lento que de carro fora do pico', () => {
    const base = {
      destino: santos,
      origem: ponto('aquario'),
      para: ponto('museu-cafe'),
      horario: '14:00',
    };
    const pe = tempoDeTrajeto({ ...base, modo: 'a-pe' });
    const carro = tempoDeTrajeto({ ...base, modo: 'carro' });
    expect(pe.duracao_min).toBeGreaterThan(carro.duracao_min);
    expect(pe.horario_pico).toBe(false);
  });

  it('horário de pico aumenta o tempo de carro', () => {
    const base = {
      destino: santos,
      origem: ponto('aquario'),
      para: ponto('museu-cafe'),
      modo: 'carro' as const,
    };
    const fora = tempoDeTrajeto({ ...base, horario: '14:00' });
    const pico = tempoDeTrajeto({ ...base, horario: '18:00' });
    expect(pico.horario_pico).toBe(true);
    expect(pico.duracao_min).toBeGreaterThan(fora.duracao_min);
  });
});

describe('config', () => {
  it('aplica padrões da Base Sepolia', () => {
    const c = loadConfig({ PAY_TO_ADDRESS: '0x1111111111111111111111111111111111111111' });
    expect(c.X402_NETWORK).toBe('eip155:84532');
    expect(c.PORT).toBe(4021);
  });

  it('recusa endereço inválido', () => {
    expect(() => loadConfig({ PAY_TO_ADDRESS: 'abc' })).toThrow(/PAY_TO_ADDRESS/);
  });
});

describe('hospedagem', () => {
  it('é determinística e recusa grupo maior que a capacidade', () => {
    const p = {
      destino: santos,
      ids: ['stos-pousada-embare'],
      checkin: '2027-01-15',
      checkout: '2027-01-18',
      hospedes: 5,
      objetivo: undefined,
    };
    const a = disponibilidadeHospedagem(p, AGORA, '');
    expect(disponibilidadeHospedagem(p, AGORA, '')).toEqual(a);
    expect(a.hospedagens[0]).toMatchObject({
      disponivel: false,
      motivo_indisponivel: 'capacidade menor que o grupo',
      datas: { noites: 3 },
    });
  });

  it('catálogo sem objetivo não traz distância', () => {
    const c = catalogoHospedagem({ destino: santos }, AGORA, 'https://cdn.exemplo');
    expect(c.hospedagens[0]?.localizacao).not.toHaveProperty('distancia_objetivo_m');
    expect(c.hospedagens[0]?.foto_capa?.url).toMatch(/^https:\/\/cdn\.exemplo\/demo\/fotos\//);
  });
});

describe('término das sessões (roteiros sem sobreposição)', () => {
  it('agenda e bilheteria dizem quando cada sessão termina', () => {
    expect(somarMinutos('15:00', 90)).toBe('16:30');
    expect(somarMinutos('23:30', 45)).toBe('00:15');
    const a = agendaCotacoes(
      { destino: santos, atracao: barco, dataInicio: '2026-12-20', dias: 1 },
      AGORA,
    );
    expect(a.atracao.sessoes_com_termino[0]).toEqual({ inicio: '10:00', termino: '11:30' });
    const b = bilheteriaCotacoes(
      { destino: santos, atracao: barco, data: '2026-12-20', pessoas: 2 },
      AGORA,
    );
    expect(b.sessoes.map((x) => x.termina_as)).toEqual(['11:30', '13:00', '16:00', '17:30']);
  });
});
