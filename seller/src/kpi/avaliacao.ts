/**
 * KPI da especificação (seção 7): % de planos de hospedagem que atendem às preferências do
 * viajante (orçamento total, nº de pessoas, distância máxima até o objetivo, disponibilidade),
 * comparando duas estratégias de compra de informação sobre os mesmos 20 pedidos sintéticos.
 *
 * - "só barato": compra só /hospedagem/catalogo (0,01) e escolhe a diária de referência mais
 *   barata que cabe no grupo e na distância. Não sabe vagas nem preço final.
 * - "agente": compra o catálogo, leva até 3 finalistas para /hospedagem/disponibilidade (0,03) e
 *   escolhe a mais barata disponível dentro do orçamento; se nenhuma cabe, diz isso ao usuário.
 *
 * A verdade vem da disponibilidade de todas as hospedagens (dados simulados e determinísticos).
 * Mede a política de compra do agente, não o texto do modelo.
 */
import { findDestino } from '../data/destinos.js';
import {
  catalogoHospedagem,
  disponibilidadeHospedagem,
  listarHospedagens,
} from '../data/hospedagens.js';

export interface Caso {
  id: number;
  checkin: string;
  checkout: string;
  hospedes: number;
  objetivo: string;
  distanciaMaxM: number;
  orcamentoBrl: number;
}

export interface Plano {
  escolha?: string;
  gastoUsdc: number;
  /** O plano atende às preferências, ou avisa corretamente que nada atende. */
  correto: boolean;
  totalBrl?: number;
  distanciaM?: number;
}

type ItemDisp = ReturnType<typeof disponibilidadeHospedagem>['hospedagens'][number];
type Encontrada = Extract<ItemDisp, { nome: string }>;
const encontradas = (xs: readonly ItemDisp[]): Encontrada[] =>
  xs.filter((h): h is Encontrada => h.encontrado);

const PRECO = { catalogo: 0.01, disponibilidade: 0.03 } as const;
const AGORA = new Date('2026-12-13T12:00:00Z');

function noites(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

function contexto(c: Caso) {
  const destino = findDestino('santos');
  const objetivo = destino?.pontos.find((p) => p.id === c.objetivo);
  if (!destino || !objetivo) throw new Error(`caso ${String(c.id)}: destino ou objetivo inválido`);
  const verdade = disponibilidadeHospedagem(
    {
      destino,
      ids: listarHospedagens(destino).map((h) => h.id),
      checkin: c.checkin,
      checkout: c.checkout,
      hospedes: c.hospedes,
      objetivo,
    },
    AGORA,
    '',
  ).hospedagens;
  const reais = encontradas(verdade);
  const atende = (id: string) => {
    const h = reais.find((x) => x.id === id);
    return Boolean(
      h?.disponivel &&
      h.preco.total <= c.orcamentoBrl &&
      (h.localizacao.distancia_objetivo_m ?? Infinity) <= c.distanciaMaxM,
    );
  };
  const existeViavel = reais.some((h) => atende(h.id));
  const catalogo = catalogoHospedagem({ destino, objetivo, hospedes: c.hospedes }, AGORA, '')
    .hospedagens.filter((h) => (h.localizacao.distancia_objetivo_m ?? Infinity) <= c.distanciaMaxM)
    .sort((a, b) => a.diaria_media - b.diaria_media);
  return { destino, objetivo, reais, atende, existeViavel, catalogo };
}

export function soBarato(c: Caso): Plano {
  const { reais, atende, existeViavel, catalogo } = contexto(c);
  const estimado = catalogo.find(
    (h) => h.diaria_media * noites(c.checkin, c.checkout) <= c.orcamentoBrl,
  );
  if (!estimado) return { gastoUsdc: PRECO.catalogo, correto: !existeViavel };
  const real = reais.find((h) => h.id === estimado.id);
  return {
    escolha: estimado.id,
    gastoUsdc: PRECO.catalogo,
    correto: atende(estimado.id),
    ...(real ? { totalBrl: real.preco.total } : {}),
    ...(real?.localizacao.distancia_objetivo_m !== undefined
      ? { distanciaM: real.localizacao.distancia_objetivo_m }
      : {}),
  };
}

export function agente(c: Caso): Plano {
  const { destino, objetivo, atende, existeViavel, catalogo } = contexto(c);
  const finalistas = catalogo.slice(0, 3).map((h) => h.id);
  if (!finalistas.length) return { gastoUsdc: PRECO.catalogo, correto: !existeViavel };
  const consulta = encontradas(
    disponibilidadeHospedagem(
      {
        destino,
        ids: finalistas,
        checkin: c.checkin,
        checkout: c.checkout,
        hospedes: c.hospedes,
        objetivo,
      },
      AGORA,
      '',
    ).hospedagens,
  );
  const escolha = consulta
    .filter((h) => h.disponivel && h.preco.total <= c.orcamentoBrl)
    .sort((a, b) => a.preco.total - b.preco.total)[0];
  const gastoUsdc = PRECO.catalogo + PRECO.disponibilidade;
  if (!escolha) return { gastoUsdc, correto: !existeViavel };
  return {
    escolha: escolha.id,
    gastoUsdc,
    correto: atende(escolha.id),
    totalBrl: escolha.preco.total,
    ...(escolha.localizacao.distancia_objetivo_m !== undefined
      ? { distanciaM: escolha.localizacao.distancia_objetivo_m }
      : {}),
  };
}

/** 20 pedidos sintéticos: fins de semana e dias úteis, grupos de 2 a 6, orçamentos apertados e folgados. */
export const CASOS: readonly Caso[] = (() => {
  const objetivos = ['praia-gonzaga', 'aquario', 'cais-escuna', 'museu-cafe'];
  const datas = [
    ['2027-01-15', '2027-01-17'],
    ['2027-01-19', '2027-01-21'],
    ['2027-02-05', '2027-02-08'],
    ['2027-02-10', '2027-02-11'],
    ['2027-03-12', '2027-03-14'],
  ] as const;
  const grupos = [2, 4, 3, 5, 6];
  const casos: Caso[] = [];
  for (let i = 0; i < 20; i++) {
    const [checkin, checkout] = datas[i % datas.length] ?? datas[0];
    const hospedes = grupos[(i * 3) % grupos.length] ?? 2;
    const n = noites(checkin, checkout);
    casos.push({
      id: i + 1,
      checkin,
      checkout,
      hospedes,
      objetivo: objetivos[i % objetivos.length] ?? 'praia-gonzaga',
      distanciaMaxM: [1500, 3000, 5000][i % 3] ?? 3000,
      orcamentoBrl: n * ([300, 400, 550, 700][i % 4] ?? 400),
    });
  }
  return casos;
})();

export function resumir(planos: readonly Plano[]) {
  const n = planos.length || 1;
  const corretos = planos.filter((p) => p.correto).length;
  const comDist = planos.filter((p) => p.correto && p.distanciaM !== undefined);
  const gasto = planos.reduce((t, p) => t + p.gastoUsdc, 0);
  return {
    kpi: corretos / n,
    corretos,
    gastoMedioUsdc: gasto / n,
    gastoPorPlanoCertoUsdc: corretos ? gasto / corretos : Infinity,
    distanciaMediaM: comDist.length
      ? Math.round(comDist.reduce((t, p) => t + (p.distanciaM ?? 0), 0) / comDist.length)
      : undefined,
  };
}
