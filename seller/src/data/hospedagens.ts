import { createRng, hashSeed, randInt, roundMoney } from '../rng.js';
import type { Destino, Ponto } from './destinos.js';

export type TipoHospedagem = 'hotel' | 'pousada' | 'apartamento' | 'chale';

/** Hospedagens de vitrine (fictícias). Estrutura e avaliações são geradas de forma determinística. */
interface HospedagemBase {
  id: string;
  destino: string;
  nome: string;
  tipo: TipoHospedagem;
  bairro: string;
  lat: number;
  lon: number;
  diariaBase: number;
  capacidade: number;
}

const HOSPEDAGENS: readonly HospedagemBase[] = [
  {
    id: 'stos-chale-mar-azul',
    destino: 'santos',
    nome: 'Chalé Mar Azul',
    tipo: 'chale',
    bairro: 'Gonzaga',
    lat: -23.9668,
    lon: -46.3311,
    diariaBase: 420,
    capacidade: 5,
  },
  {
    id: 'stos-hotel-orla-gonzaga',
    destino: 'santos',
    nome: 'Hotel Orla Gonzaga',
    tipo: 'hotel',
    bairro: 'Gonzaga',
    lat: -23.9691,
    lon: -46.3349,
    diariaBase: 520,
    capacidade: 4,
  },
  {
    id: 'stos-apto-boqueirao',
    destino: 'santos',
    nome: 'Apartamento Boqueirão Vista',
    tipo: 'apartamento',
    bairro: 'Boqueirão',
    lat: -23.9712,
    lon: -46.3226,
    diariaBase: 330,
    capacidade: 6,
  },
  {
    id: 'stos-pousada-ponta',
    destino: 'santos',
    nome: 'Pousada Ponta da Praia',
    tipo: 'pousada',
    bairro: 'Ponta da Praia',
    lat: -23.9836,
    lon: -46.3045,
    diariaBase: 290,
    capacidade: 4,
  },
  {
    id: 'stos-hotel-centro-historico',
    destino: 'santos',
    nome: 'Hotel Centro Histórico',
    tipo: 'hotel',
    bairro: 'Centro',
    lat: -23.9353,
    lon: -46.3262,
    diariaBase: 210,
    capacidade: 4,
  },
  {
    id: 'stos-apto-vila-mathias',
    destino: 'santos',
    nome: 'Apartamento Vila Mathias',
    tipo: 'apartamento',
    bairro: 'Vila Mathias',
    lat: -23.9491,
    lon: -46.3205,
    diariaBase: 240,
    capacidade: 5,
  },
  {
    id: 'stos-chale-jose-menino',
    destino: 'santos',
    nome: 'Chalé José Menino',
    tipo: 'chale',
    bairro: 'José Menino',
    lat: -23.9662,
    lon: -46.3498,
    diariaBase: 380,
    capacidade: 6,
  },
  {
    id: 'stos-pousada-embare',
    destino: 'santos',
    nome: 'Pousada Embaré',
    tipo: 'pousada',
    bairro: 'Embaré',
    lat: -23.9752,
    lon: -46.3139,
    diariaBase: 260,
    capacidade: 3,
  },
  {
    id: 'flo-pousada-lagoa',
    destino: 'florianopolis',
    nome: 'Pousada Lagoa Serena',
    tipo: 'pousada',
    bairro: 'Lagoa da Conceição',
    lat: -27.6012,
    lon: -48.4712,
    diariaBase: 340,
    capacidade: 4,
  },
  {
    id: 'flo-chale-joaquina',
    destino: 'florianopolis',
    nome: 'Chalé Dunas da Joaquina',
    tipo: 'chale',
    bairro: 'Joaquina',
    lat: -27.6255,
    lon: -48.4528,
    diariaBase: 460,
    capacidade: 6,
  },
  {
    id: 'flo-hotel-jurere',
    destino: 'florianopolis',
    nome: 'Hotel Jurerê Mar',
    tipo: 'hotel',
    bairro: 'Jurerê',
    lat: -27.4402,
    lon: -48.4985,
    diariaBase: 620,
    capacidade: 4,
  },
  {
    id: 'flo-apto-centro',
    destino: 'florianopolis',
    nome: 'Apartamento Centro Ilha',
    tipo: 'apartamento',
    bairro: 'Centro',
    lat: -27.5951,
    lon: -48.5498,
    diariaBase: 280,
    capacidade: 5,
  },
  {
    id: 'flo-apto-campeche',
    destino: 'florianopolis',
    nome: 'Apartamento Campeche Sul',
    tipo: 'apartamento',
    bairro: 'Campeche',
    lat: -27.677,
    lon: -48.488,
    diariaBase: 310,
    capacidade: 6,
  },
  {
    id: 'rio-hotel-copacabana',
    destino: 'rio-de-janeiro',
    nome: 'Hotel Posto 5 Copacabana',
    tipo: 'hotel',
    bairro: 'Copacabana',
    lat: -22.9745,
    lon: -43.188,
    diariaBase: 580,
    capacidade: 4,
  },
  {
    id: 'rio-apto-ipanema',
    destino: 'rio-de-janeiro',
    nome: 'Apartamento Ipanema Praia',
    tipo: 'apartamento',
    bairro: 'Ipanema',
    lat: -22.9852,
    lon: -43.2049,
    diariaBase: 690,
    capacidade: 6,
  },
  {
    id: 'rio-pousada-santa-teresa',
    destino: 'rio-de-janeiro',
    nome: 'Pousada Santa Teresa',
    tipo: 'pousada',
    bairro: 'Santa Teresa',
    lat: -22.9213,
    lon: -43.186,
    diariaBase: 360,
    capacidade: 4,
  },
  {
    id: 'rio-apto-botafogo',
    destino: 'rio-de-janeiro',
    nome: 'Apartamento Botafogo Vista',
    tipo: 'apartamento',
    bairro: 'Botafogo',
    lat: -22.9497,
    lon: -43.182,
    diariaBase: 420,
    capacidade: 5,
  },
  {
    id: 'rio-hotel-centro',
    destino: 'rio-de-janeiro',
    nome: 'Hotel Centro Carioca',
    tipo: 'hotel',
    bairro: 'Centro',
    lat: -22.9055,
    lon: -43.177,
    diariaBase: 290,
    capacidade: 3,
  },
  {
    id: 'cjo-chale-capivari',
    destino: 'campos-do-jordao',
    nome: 'Chalé Lareira Capivari',
    tipo: 'chale',
    bairro: 'Capivari',
    lat: -22.7231,
    lon: -45.5822,
    diariaBase: 520,
    capacidade: 5,
  },
  {
    id: 'cjo-pousada-araucaria',
    destino: 'campos-do-jordao',
    nome: 'Pousada das Araucárias',
    tipo: 'pousada',
    bairro: 'Vila Inglesa',
    lat: -22.7178,
    lon: -45.5689,
    diariaBase: 410,
    capacidade: 4,
  },
  {
    id: 'cjo-hotel-montanha',
    destino: 'campos-do-jordao',
    nome: 'Hotel Montanha Azul',
    tipo: 'hotel',
    bairro: 'Alto do Capivari',
    lat: -22.7302,
    lon: -45.5716,
    diariaBase: 690,
    capacidade: 4,
  },
  {
    id: 'cjo-chale-horto',
    destino: 'campos-do-jordao',
    nome: 'Chalé Bosque do Horto',
    tipo: 'chale',
    bairro: 'Horto Florestal',
    lat: -22.6908,
    lon: -45.489,
    diariaBase: 380,
    capacidade: 6,
  },
  {
    id: 'gra-hotel-centro',
    destino: 'gramado',
    nome: 'Hotel Rua Coberta',
    tipo: 'hotel',
    bairro: 'Centro',
    lat: -29.3779,
    lon: -50.8762,
    diariaBase: 640,
    capacidade: 4,
  },
  {
    id: 'gra-chale-lago',
    destino: 'gramado',
    nome: 'Chalé Lago Negro',
    tipo: 'chale',
    bairro: 'Lago Negro',
    lat: -29.3901,
    lon: -50.8668,
    diariaBase: 560,
    capacidade: 6,
  },
  {
    id: 'gra-pousada-planalto',
    destino: 'gramado',
    nome: 'Pousada Planalto Serrano',
    tipo: 'pousada',
    bairro: 'Planalto',
    lat: -29.3702,
    lon: -50.8815,
    diariaBase: 390,
    capacidade: 4,
  },
  {
    id: 'gra-apto-canela',
    destino: 'gramado',
    nome: 'Apartamento Canela Centro',
    tipo: 'apartamento',
    bairro: 'Canela',
    lat: -29.3631,
    lon: -50.8156,
    diariaBase: 300,
    capacidade: 5,
  },
  {
    id: 'bar-hotel-centro',
    destino: 'bariloche',
    nome: 'Hotel Centro Cívico',
    tipo: 'hotel',
    bairro: 'Centro',
    lat: -41.1342,
    lon: -71.3071,
    diariaBase: 520,
    capacidade: 4,
  },
  {
    id: 'bar-cabana-catedral',
    destino: 'bariloche',
    nome: 'Cabana Pé do Catedral',
    tipo: 'chale',
    bairro: 'Villa Catedral',
    lat: -41.1662,
    lon: -71.4335,
    diariaBase: 780,
    capacidade: 6,
  },
  {
    id: 'bar-apto-lago',
    destino: 'bariloche',
    nome: 'Apartamento Vista Nahuel Huapi',
    tipo: 'apartamento',
    bairro: 'Costanera',
    lat: -41.1301,
    lon: -71.3235,
    diariaBase: 450,
    capacidade: 5,
  },
  {
    id: 'bar-pousada-llao',
    destino: 'bariloche',
    nome: 'Hostería Bosque Llao Llao',
    tipo: 'pousada',
    bairro: 'Llao Llao',
    lat: -41.0545,
    lon: -71.5201,
    diariaBase: 610,
    capacidade: 4,
  },
];

const FONTE_SIMULADA = { tipo: 'simulada', nome: 'Fornecedor simulado (demo)' } as const;

const COMODIDADES = [
  'ar-condicionado',
  'wifi',
  'estacionamento',
  'piscina',
  'churrasqueira',
  'roupa-de-cama',
  'aceita-pets',
  'acessivel',
] as const;

const DESTAQUES_BONS = [
  'Pertinho da praia',
  'Cozinha bem equipada',
  'Anfitrião atencioso',
  'Muito limpo',
  'Ótimo custo-benefício',
  'Vista para o mar',
];
const DESTAQUES_ATENCAO = [
  'Rua barulhenta à noite',
  'Wi-Fi instável',
  'Estacionamento pequeno',
  'Chuveiro fraco',
  'Sem elevador',
];

export function distanciaMetros(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(h)));
}

function pick<T>(rng: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rng() * xs.length)] as T;
}

function avaliacao(h: HospedagemBase) {
  const rng = createRng(hashSeed('avaliacao', h.id));
  const nota = Math.round((3.6 + rng() * 1.3) * 10) / 10;
  return { nota, total: randInt(rng, 25, 480), rng };
}

function fotos(h: HospedagemBase, baseUrl: string, quantas: number) {
  const comodos = ['fachada', 'quarto', 'banheiro', 'cozinha', 'vista'].slice(0, quantas);
  return comodos.map((c) => ({
    url: `${baseUrl}/demo/fotos/${h.tipo}/${c}-0${(hashSeed(h.id, c) % 3) + 1}.svg`,
    legenda: `${c.charAt(0).toUpperCase()}${c.slice(1)}`,
    ilustrativa: true,
  }));
}

export function listarHospedagens(destino: Destino) {
  return HOSPEDAGENS.filter((h) => h.destino === destino.id);
}

export function findHospedagem(id: string) {
  return HOSPEDAGENS.find((h) => h.id === id);
}

function diariaDoDia(h: HospedagemBase, data: string) {
  const rng = createRng(hashSeed('diaria', h.id, data));
  const dia = new Date(`${data}T12:00:00Z`).getUTCDay();
  const fds = dia === 5 || dia === 6 ? 1.25 : 1;
  return roundMoney(h.diariaBase * fds * (0.92 + rng() * 0.16));
}

// ---------- /hospedagem/catalogo (barato, atualização diária) ----------

export interface CatalogoParams {
  destino: Destino;
  objetivo?: Ponto | undefined;
  hospedes?: number | undefined;
}

export function catalogoHospedagem(p: CatalogoParams, agora: Date, assetsUrl: string) {
  const hoje = new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  const itens = listarHospedagens(p.destino)
    .filter((h) => !p.hospedes || h.capacidade >= p.hospedes)
    .map((h) => {
      const { nota, total } = avaliacao(h);
      return {
        id: h.id,
        nome: h.nome,
        tipo: h.tipo,
        bairro: h.bairro,
        capacidade: h.capacidade,
        diaria_media: h.diariaBase,
        avaliacoes: { nota, total },
        // Comodidades fixas do imóvel (para filtrar requisitos como garagem); vagas e preço final, só na disponibilidade.
        comodidades: estrutura(h).comodidades,
        localizacao: {
          lat: h.lat,
          lon: h.lon,
          ...(p.objetivo
            ? {
                objetivo: p.objetivo.nome,
                distancia_objetivo_m: distanciaMetros(h, p.objetivo),
                distancia_tipo: 'linha-reta',
              }
            : {}),
        },
        foto_capa: fotos(h, assetsUrl, 1)[0],
        verificado: {
          estrutura_completa: false,
          disponibilidade: false,
        },
        fonte: { ...FONTE_SIMULADA, url: `/fontes/${h.id}` },
      };
    });
  return {
    destino: p.destino.id,
    moeda: 'BRL',
    atualizado_em: `${hoje}T06:00:00-03:00`,
    observacao:
      'Diária média de referência e distância em linha reta. Disponibilidade, preço final e estrutura completa só em /hospedagem/disponibilidade.',
    hospedagens: itens,
  };
}

// ---------- /hospedagem/disponibilidade (premium, tempo real) ----------

export interface DisponibilidadeParams {
  destino: Destino;
  ids: string[];
  checkin: string;
  checkout: string;
  hospedes: number;
  objetivo?: Ponto | undefined;
}

function noites(checkin: string, checkout: string): string[] {
  const out: string[] = [];
  const d = new Date(`${checkin}T12:00:00Z`);
  const fim = new Date(`${checkout}T12:00:00Z`);
  while (d < fim) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function estrutura(h: HospedagemBase) {
  const rng = createRng(hashSeed('estrutura', h.id));
  const quartos = Math.max(1, Math.ceil(h.capacidade / 2) - (h.tipo === 'hotel' ? 1 : 0));
  const casal = Math.min(quartos, Math.floor(h.capacidade / 2));
  const solteiro = h.capacidade - casal * 2;
  const cozinha =
    h.tipo === 'hotel'
      ? { tipo: 'nenhuma', itens: [] as string[] }
      : h.tipo === 'pousada'
        ? { tipo: 'compacta', itens: ['frigobar', 'micro-ondas'] }
        : { tipo: 'completa', itens: ['fogao', 'geladeira', 'micro-ondas', 'utensilios'] };
  const comodidades = COMODIDADES.filter(() => rng() > 0.45);
  return {
    // Hotel vende um quarto família (todos no mesmo quarto); chalé, pousada e apartamento, a unidade inteira.
    unidade: h.tipo === 'hotel' ? 'quarto família' : 'unidade inteira',
    quartos,
    camas: [
      ...(casal ? [{ tipo: 'casal', qtd: casal }] : []),
      ...(solteiro ? [{ tipo: 'solteiro', qtd: solteiro }] : []),
    ],
    banheiros: Math.max(1, Math.round(quartos * 0.7)),
    capacidade_max: h.capacidade,
    area_m2: 25 + quartos * 22 + randInt(rng, 0, 15),
    cozinha,
    comodidades: comodidades.length ? [...comodidades] : ['wifi'],
  };
}

/**
 * Política de cancelamento simulada, como a de um fornecedor real: grátis até um prazo antes do
 * check-in (14:00), depois multa. Hotel: 48 h e 1 diária; demais: 7 dias e 50% do total.
 */
export interface PoliticaCancelamento {
  gratis_ate_horas: number;
  multa: { tipo: 'diarias'; quantidade: number } | { tipo: 'percentual'; valor: number };
  texto: string;
}

export function politicaCancelamento(tipo: string): PoliticaCancelamento {
  return tipo === 'hotel'
    ? {
        gratis_ate_horas: 48,
        multa: { tipo: 'diarias', quantidade: 1 },
        texto: 'Grátis até 48 h antes do check-in; depois, multa de 1 diária',
      }
    : {
        gratis_ate_horas: 168,
        multa: { tipo: 'percentual', valor: 50 },
        texto: 'Grátis até 7 dias antes do check-in; depois, multa de 50% do total',
      };
}

export function disponibilidadeHospedagem(
  p: DisponibilidadeParams,
  agora: Date,
  assetsUrl: string,
) {
  const datas = noites(p.checkin, p.checkout);
  const itens = p.ids.map((id) => {
    const h = findHospedagem(id);
    if (h?.destino !== p.destino.id) return { id, encontrado: false };
    const ocupacao = createRng(hashSeed('ocupacao', h.id, p.checkin, p.checkout));
    const cabe = h.capacidade >= p.hospedes;
    const disponivel = cabe && ocupacao() > 0.2;
    const diarias = datas.map((d) => diariaDoDia(h, d));
    const subtotal = roundMoney(diarias.reduce((t, x) => t + x, 0));
    const taxas = roundMoney(60 + subtotal * 0.05);
    const { nota, total, rng } = avaliacao(h);
    return {
      id: h.id,
      encontrado: true,
      nome: h.nome,
      tipo: h.tipo,
      disponivel,
      motivo_indisponivel: disponivel
        ? undefined
        : cabe
          ? 'sem vagas nas datas'
          : 'capacidade menor que o grupo',
      datas: { checkin: p.checkin, checkout: p.checkout, noites: datas.length },
      hospedes: p.hospedes,
      preco: {
        moeda: 'BRL',
        diaria_media: datas.length ? roundMoney(subtotal / datas.length) : 0,
        taxas,
        total: roundMoney(subtotal + taxas),
      },
      localizacao: {
        bairro: h.bairro,
        lat: h.lat,
        lon: h.lon,
        ...(p.objetivo
          ? { objetivo: p.objetivo.nome, distancia_objetivo_m: distanciaMetros(h, p.objetivo) }
          : {}),
      },
      estrutura: estrutura(h),
      avaliacoes: {
        nota,
        total,
        destaques: [
          pick(rng, DESTAQUES_BONS),
          pick(rng, DESTAQUES_BONS),
          pick(rng, DESTAQUES_ATENCAO),
        ]
          .filter((x, i, xs) => xs.indexOf(x) === i)
          // Avaliação não contradiz a estrutura (hotel não tem cozinha).
          .filter((x) => !(h.tipo === 'hotel' && x === 'Cozinha bem equipada')),
      },
      condicoes: {
        checkin: '14:00',
        checkout: '11:00',
        cancelamento: politicaCancelamento(h.tipo).texto,
        politica_cancelamento: politicaCancelamento(h.tipo),
      },
      fotos: fotos(h, assetsUrl, 5),
      verificado: { estrutura_completa: true, disponibilidade: true },
      fonte: {
        ...FONTE_SIMULADA,
        url: `/fontes/${h.id}`,
        consultado_em: agora.toISOString(),
      },
    };
  });
  return { destino: p.destino.id, consultado_em: agora.toISOString(), hospedagens: itens };
}

/** Registro bruto para a página "Ver na fonte" da demo. */
export function registroFonte(id: string) {
  const h = findHospedagem(id);
  if (!h) return undefined;
  return {
    aviso: 'Fonte simulada: dados fictícios gerados para demonstração.',
    fonte: FONTE_SIMULADA,
    registro: { ...h, estrutura: estrutura(h), avaliacoes: { nota: avaliacao(h).nota } },
  };
}
