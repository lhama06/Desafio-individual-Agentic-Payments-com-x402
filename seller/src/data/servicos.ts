import { createRng, hashSeed, randInt, roundMoney } from '../rng.js';
import type { Atracao, Destino, Ponto } from './destinos.js';

const FONTE_SIMULADA = { tipo: 'simulada', nome: 'Fornecedor simulado (demo)' } as const;

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isWeekend(isoDate: string): boolean {
  const day = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function minutesOf(hhmm: string): number {
  const [h = '0', m = '0'] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

/** Data (AAAA-MM-DD) e minutos do dia no fuso de São Paulo (UTC-3, sem horário de verão). */
export function localNow(agora: Date): { data: string; minutos: number } {
  const local = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  return {
    data: local.toISOString().slice(0, 10),
    minutos: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

function precoDoDia(destino: Destino, atracao: Atracao, data: string): number {
  const rng = createRng(hashSeed('agenda', destino.id, atracao.id, data));
  const fimDeSemana = isWeekend(data) ? 1.2 : 1;
  const variacao = 0.9 + rng() * 0.2;
  return roundMoney(atracao.precoBase * fimDeSemana * variacao);
}

/** "15:00" + 90 → "16:30" (para montar roteiros sem sobrepor atividades). */
export function somarMinutos(horario: string, minutos: number): string {
  const total = minutesOf(horario) + minutos;
  const h = Math.floor(total / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// ---------- /agenda/cotacoes (barato, atualização diária) ----------

export interface AgendaParams {
  destino: Destino;
  atracao: Atracao;
  dataInicio: string;
  dias: number;
}

export function agendaCotacoes(p: AgendaParams, agora: Date) {
  const hoje = localNow(agora).data;
  return {
    destino: p.destino.id,
    atracao: {
      id: p.atracao.id,
      nome: p.atracao.nome,
      duracao_min: p.atracao.duracaoMin,
      sessoes_com_termino: p.atracao.horarios.map((inicio) => ({
        inicio,
        termino: somarMinutos(inicio, p.atracao.duracaoMin),
      })),
    },
    moeda: 'BRL',
    atualizado_em: `${hoje}T06:00:00-03:00`,
    observacao:
      'Preço de referência por pessoa, atualizado uma vez por dia. Não informa vagas: para lugares agora, consulte a bilheteria.',
    dias: Array.from({ length: p.dias }, (_, i) => {
      const data = addDays(p.dataInicio, i);
      return {
        data,
        preco_referencia_pessoa: precoDoDia(p.destino, p.atracao, data),
        sessoes: p.atracao.horarios,
      };
    }),
    fonte: FONTE_SIMULADA,
  };
}

// ---------- /bilheteria/cotacoes (premium, tempo real) ----------

export interface BilheteriaParams {
  destino: Destino;
  atracao: Atracao;
  data: string;
  pessoas: number;
}

export function bilheteriaCotacoes(p: BilheteriaParams, agora: Date) {
  const { data: hoje, minutos: agoraMin } = localNow(agora);
  const base = precoDoDia(p.destino, p.atracao, p.data);
  const sessoes = p.atracao.horarios.map((horario) => {
    const rng = createRng(hashSeed('bilheteria', p.destino.id, p.atracao.id, p.data, horario));
    const vendidos = randInt(rng, Math.floor(p.atracao.capacidade * 0.6), p.atracao.capacidade);
    const vagas = p.atracao.capacidade - vendidos;
    const encerrada = p.data < hoje || (p.data === hoje && minutesOf(horario) <= agoraMin);
    const precoPessoa = roundMoney(base * 1.05); // taxa de serviço de 5%
    return {
      horario,
      termina_as: somarMinutos(horario, p.atracao.duracaoMin),
      status: encerrada ? 'encerrada' : vagas === 0 ? 'esgotada' : 'aberta',
      vagas: encerrada ? 0 : vagas,
      atende_grupo: !encerrada && vagas >= p.pessoas,
      preco_final_pessoa: precoPessoa,
      preco_total_grupo: roundMoney(precoPessoa * p.pessoas),
    };
  });
  return {
    destino: p.destino.id,
    atracao: { id: p.atracao.id, nome: p.atracao.nome, duracao_min: p.atracao.duracaoMin },
    data: p.data,
    pessoas: p.pessoas,
    moeda: 'BRL',
    consultado_em: agora.toISOString(),
    sessoes,
    fonte: FONTE_SIMULADA,
  };
}

// ---------- /mobilidade/tempo-de-trajeto (complementar) ----------

export const MODOS = ['a-pe', 'carro', 'onibus'] as const;
export type Modo = (typeof MODOS)[number];

const VELOCIDADE_KMH: Record<Modo, number> = { 'a-pe': 4.8, carro: 25, onibus: 15 };
const ESPERA_MIN: Record<Modo, number> = { 'a-pe': 0, carro: 5, onibus: 10 };

function distanciaKm(a: Ponto, b: Ponto): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export interface TrajetoParams {
  destino: Destino;
  origem: Ponto;
  para: Ponto;
  horario: string;
  modo: Modo;
}

export function tempoDeTrajeto(p: TrajetoParams) {
  const km = distanciaKm(p.origem, p.para) * 1.3; // fator de rota (ruas não são linha reta)
  const min = minutesOf(p.horario);
  const pico = (min >= 7 * 60 && min < 9 * 60) || (min >= 17 * 60 && min < 19 * 60);
  const fatorTransito = p.modo !== 'a-pe' && pico ? 1.4 : 1;
  const deslocamento = (km / VELOCIDADE_KMH[p.modo]) * 60 * fatorTransito;
  const duracao = Math.max(1, Math.round(deslocamento + ESPERA_MIN[p.modo]));
  return {
    destino: p.destino.id,
    origem: { id: p.origem.id, nome: p.origem.nome },
    para: { id: p.para.id, nome: p.para.nome },
    horario_saida: p.horario,
    modo: p.modo,
    distancia_km: Math.round(km * 10) / 10,
    duracao_min: duracao,
    horario_pico: pico,
    fonte: FONTE_SIMULADA,
  };
}
