export interface Ponto {
  id: string;
  nome: string;
  tipo: 'atracao' | 'praia' | 'terminal' | 'centro';
  lat: number;
  lon: number;
}

export interface Atracao {
  id: string;
  nome: string;
  /** Ponto onde a atração começa (para o cálculo de trajeto). */
  pontoId: string;
  /** Preço de referência por pessoa, em reais. */
  precoBase: number;
  /** Horários das sessões, no fuso do destino. */
  horarios: string[];
  /** Capacidade de cada sessão. */
  capacidade: number;
  duracaoMin: number;
}

export interface Destino {
  id: string;
  nome: string;
  pais: string;
  /** Moeda dos preços devolvidos pelo seller (sempre BRL; destinos no exterior já vêm convertidos). */
  moeda: string;
  /** Moeda local do destino, só informativa. */
  moedaLocal: string;
  fuso: string;
  /** Estilos de viagem atendidos (para a descoberta). */
  estilos: string[];
  /** Clima e melhor época, texto fixo e simulado (sem previsão do tempo nesta versão). */
  clima: string;
  pontos: Ponto[];
  atracoes: Atracao[];
}

/** Destinos de vitrine, com dados curados para a demo. Todos os dados são fictícios. */
export const DESTINOS: readonly Destino[] = [
  {
    id: 'santos',
    nome: 'Santos',
    pais: 'BR',
    moeda: 'BRL',
    moedaLocal: 'BRL',
    fuso: 'America/Sao_Paulo',
    estilos: ['praia', 'cidade', 'familia'],
    clima:
      'Litoral de SP: quente o ano todo; verão (dez–mar) com pancadas de chuva à tarde. Sem neve.',
    pontos: [
      { id: 'aquario', nome: 'Aquário de Santos', tipo: 'atracao', lat: -23.9858, lon: -46.3087 },
      {
        id: 'praia-gonzaga',
        nome: 'Praia do Gonzaga',
        tipo: 'praia',
        lat: -23.9681,
        lon: -46.3325,
      },
      {
        id: 'cais-escuna',
        nome: 'Cais das Escunas (Ponta da Praia)',
        tipo: 'atracao',
        lat: -23.9873,
        lon: -46.2996,
      },
      { id: 'museu-cafe', nome: 'Museu do Café', tipo: 'atracao', lat: -23.9346, lon: -46.3279 },
      { id: 'monte-serrat', nome: 'Monte Serrat', tipo: 'atracao', lat: -23.9387, lon: -46.3346 },
      {
        id: 'rodoviaria',
        nome: 'Rodoviária de Santos',
        tipo: 'terminal',
        lat: -23.9363,
        lon: -46.3249,
      },
    ],
    atracoes: [
      {
        id: 'passeio-de-barco',
        nome: 'Passeio de escuna pela baía',
        pontoId: 'cais-escuna',
        precoBase: 80,
        horarios: ['10:00', '11:30', '14:30', '16:00'],
        capacidade: 40,
        duracaoMin: 90,
      },
      {
        id: 'bonde-turistico',
        nome: 'Bonde turístico do centro histórico',
        pontoId: 'museu-cafe',
        precoBase: 10,
        horarios: ['11:00', '13:00', '15:00', '17:00'],
        capacidade: 30,
        duracaoMin: 40,
      },
      {
        id: 'monte-serrat-funicular',
        nome: 'Funicular do Monte Serrat',
        pontoId: 'monte-serrat',
        precoBase: 45,
        horarios: ['09:00', '12:00', '15:00', '17:30'],
        capacidade: 25,
        duracaoMin: 60,
      },
    ],
  },
  {
    id: 'florianopolis',
    nome: 'Florianópolis',
    pais: 'BR',
    moeda: 'BRL',
    moedaLocal: 'BRL',
    fuso: 'America/Sao_Paulo',
    estilos: ['praia', 'natureza', 'familia'],
    clima:
      'Ilha no litoral de SC: verão (dez–mar) quente e cheio; inverno (jun–ago) ameno e ventoso, de 10 a 18 °C. Sem neve.',
    pontos: [
      {
        id: 'lagoa-conceicao',
        nome: 'Lagoa da Conceição',
        tipo: 'atracao',
        lat: -27.6036,
        lon: -48.4686,
      },
      {
        id: 'praia-joaquina',
        nome: 'Praia da Joaquina',
        tipo: 'praia',
        lat: -27.629,
        lon: -48.449,
      },
      { id: 'praia-jurere', nome: 'Praia de Jurerê', tipo: 'praia', lat: -27.438, lon: -48.496 },
      {
        id: 'centro-floripa',
        nome: 'Centro e Mercado Público',
        tipo: 'centro',
        lat: -27.5973,
        lon: -48.552,
      },
      {
        id: 'ponte-hercilio',
        nome: 'Ponte Hercílio Luz',
        tipo: 'atracao',
        lat: -27.5934,
        lon: -48.5636,
      },
      {
        id: 'rodoviaria-floripa',
        nome: 'Rodoviária Rita Maria',
        tipo: 'terminal',
        lat: -27.596,
        lon: -48.559,
      },
    ],
    atracoes: [
      {
        id: 'passeio-barco-lagoa',
        nome: 'Passeio de barco na Lagoa da Conceição',
        pontoId: 'lagoa-conceicao',
        precoBase: 70,
        horarios: ['09:30', '11:00', '14:00', '16:00'],
        capacidade: 30,
        duracaoMin: 80,
      },
      {
        id: 'aula-de-surf',
        nome: 'Aula de surf na Joaquina',
        pontoId: 'praia-joaquina',
        precoBase: 120,
        horarios: ['08:00', '10:00', '15:00'],
        capacidade: 12,
        duracaoMin: 120,
      },
      {
        id: 'tour-centro-historico',
        nome: 'Tour a pé pelo centro histórico',
        pontoId: 'centro-floripa',
        precoBase: 40,
        horarios: ['10:00', '15:00'],
        capacidade: 20,
        duracaoMin: 90,
      },
    ],
  },
  {
    id: 'rio-de-janeiro',
    nome: 'Rio de Janeiro',
    pais: 'BR',
    moeda: 'BRL',
    moedaLocal: 'BRL',
    fuso: 'America/Sao_Paulo',
    estilos: ['praia', 'cidade', 'cultura'],
    clima:
      'Cidade litorânea: quente o ano todo; verão (dez–mar) acima de 30 °C, com chuvas fortes; inverno seco e agradável. Sem neve.',
    pontos: [
      {
        id: 'cristo-redentor',
        nome: 'Cristo Redentor (Corcovado)',
        tipo: 'atracao',
        lat: -22.9519,
        lon: -43.2105,
      },
      {
        id: 'pao-de-acucar',
        nome: 'Pão de Açúcar (Urca)',
        tipo: 'atracao',
        lat: -22.9486,
        lon: -43.1566,
      },
      {
        id: 'praia-copacabana',
        nome: 'Praia de Copacabana',
        tipo: 'praia',
        lat: -22.9711,
        lon: -43.1822,
      },
      {
        id: 'praia-ipanema',
        nome: 'Praia de Ipanema',
        tipo: 'praia',
        lat: -22.9838,
        lon: -43.2096,
      },
      {
        id: 'marina-gloria',
        nome: 'Marina da Glória',
        tipo: 'atracao',
        lat: -22.9196,
        lon: -43.17,
      },
      {
        id: 'rodoviaria-rio',
        nome: 'Rodoviária Novo Rio',
        tipo: 'terminal',
        lat: -22.8988,
        lon: -43.2089,
      },
    ],
    atracoes: [
      {
        id: 'trem-do-corcovado',
        nome: 'Trem do Corcovado ao Cristo Redentor',
        pontoId: 'cristo-redentor',
        precoBase: 120,
        horarios: ['08:00', '10:00', '12:00', '14:00', '16:00'],
        capacidade: 60,
        duracaoMin: 120,
      },
      {
        id: 'bondinho-pao-de-acucar',
        nome: 'Bondinho do Pão de Açúcar',
        pontoId: 'pao-de-acucar',
        precoBase: 180,
        horarios: ['09:00', '11:00', '13:00', '15:00', '17:00'],
        capacidade: 65,
        duracaoMin: 90,
      },
      {
        id: 'passeio-escuna-baia',
        nome: 'Passeio de escuna pela Baía de Guanabara',
        pontoId: 'marina-gloria',
        precoBase: 90,
        horarios: ['10:00', '14:00'],
        capacidade: 50,
        duracaoMin: 150,
      },
    ],
  },
  {
    id: 'campos-do-jordao',
    nome: 'Campos do Jordão',
    pais: 'BR',
    moeda: 'BRL',
    moedaLocal: 'BRL',
    fuso: 'America/Sao_Paulo',
    estilos: ['serra', 'frio', 'gastronomia'],
    clima:
      'Serra da Mantiqueira (1.600 m): inverno (jun–ago) frio, de -2 a 15 °C, com geada; neve praticamente não acontece. Verão ameno, com chuva à tarde.',
    pontos: [
      { id: 'capivari', nome: 'Vila Capivari', tipo: 'centro', lat: -22.7255, lon: -45.5794 },
      {
        id: 'morro-elefante',
        nome: 'Morro do Elefante',
        tipo: 'atracao',
        lat: -22.7262,
        lon: -45.578,
      },
      {
        id: 'horto-florestal',
        nome: 'Horto Florestal',
        tipo: 'atracao',
        lat: -22.6833,
        lon: -45.4797,
      },
      { id: 'amantikir', nome: 'Jardins Amantikir', tipo: 'atracao', lat: -22.7458, lon: -45.549 },
      { id: 'pico-itapeva', nome: 'Pico do Itapeva', tipo: 'atracao', lat: -22.765, lon: -45.533 },
      {
        id: 'rodoviaria-campos',
        nome: 'Rodoviária de Campos do Jordão',
        tipo: 'terminal',
        lat: -22.7389,
        lon: -45.5917,
      },
    ],
    atracoes: [
      {
        id: 'teleferico-morro-elefante',
        nome: 'Teleférico do Morro do Elefante',
        pontoId: 'morro-elefante',
        precoBase: 50,
        horarios: ['10:00', '11:30', '14:00', '16:00'],
        capacidade: 40,
        duracaoMin: 40,
      },
      {
        id: 'passeio-de-trem',
        nome: 'Passeio de trem pela serra',
        pontoId: 'capivari',
        precoBase: 70,
        horarios: ['09:00', '13:00', '15:30'],
        capacidade: 80,
        duracaoMin: 90,
      },
      {
        id: 'jardins-amantikir',
        nome: 'Visita aos Jardins Amantikir',
        pontoId: 'amantikir',
        precoBase: 60,
        horarios: ['09:00', '11:00', '14:00'],
        capacidade: 50,
        duracaoMin: 120,
      },
    ],
  },
  {
    id: 'gramado',
    nome: 'Gramado',
    pais: 'BR',
    moeda: 'BRL',
    moedaLocal: 'BRL',
    fuso: 'America/Sao_Paulo',
    estilos: ['serra', 'frio', 'gastronomia', 'familia'],
    clima:
      'Serra Gaúcha (830 m): inverno (jun–ago) frio, de 0 a 15 °C, com geada; neve natural é rara e imprevisível (poucos dias em alguns anos). O parque Snowland tem neve artificial o ano todo.',
    pontos: [
      {
        id: 'rua-coberta',
        nome: 'Rua Coberta (centro)',
        tipo: 'centro',
        lat: -29.3786,
        lon: -50.8737,
      },
      { id: 'lago-negro', nome: 'Lago Negro', tipo: 'atracao', lat: -29.3925, lon: -50.8695 },
      {
        id: 'snowland',
        nome: 'Snowland (neve indoor)',
        tipo: 'atracao',
        lat: -29.3496,
        lon: -50.8573,
      },
      { id: 'mini-mundo', nome: 'Mini Mundo', tipo: 'atracao', lat: -29.3809, lon: -50.8791 },
      {
        id: 'catedral-canela',
        nome: 'Catedral de Pedra (Canela)',
        tipo: 'atracao',
        lat: -29.3637,
        lon: -50.8124,
      },
      {
        id: 'rodoviaria-gramado',
        nome: 'Rodoviária de Gramado',
        tipo: 'terminal',
        lat: -29.3756,
        lon: -50.8754,
      },
    ],
    atracoes: [
      {
        id: 'snowland-neve-indoor',
        nome: 'Snowland: neve artificial, esqui e snowboard',
        pontoId: 'snowland',
        precoBase: 250,
        horarios: ['10:00', '12:00', '14:00', '16:00'],
        capacidade: 80,
        duracaoMin: 180,
      },
      {
        id: 'pedalinho-lago-negro',
        nome: 'Pedalinho no Lago Negro',
        pontoId: 'lago-negro',
        precoBase: 40,
        horarios: ['09:00', '10:30', '14:00', '16:00'],
        capacidade: 20,
        duracaoMin: 30,
      },
      {
        id: 'mini-mundo-visita',
        nome: 'Visita ao Mini Mundo',
        pontoId: 'mini-mundo',
        precoBase: 60,
        horarios: ['09:00', '11:00', '14:00', '16:00'],
        capacidade: 60,
        duracaoMin: 60,
      },
    ],
  },
  {
    id: 'bariloche',
    nome: 'San Carlos de Bariloche',
    pais: 'AR',
    moeda: 'BRL',
    moedaLocal: 'ARS',
    fuso: 'America/Argentina/Buenos_Aires',
    estilos: ['neve', 'montanha', 'frio', 'natureza'],
    clima:
      'Patagônia argentina, Hemisfério Sul: neve de verdade de junho a setembro, com temporada de esqui no Cerro Catedral de julho a setembro. No verão (dez–fev) não há neve na cidade: lagos, trilhas e 20 a 25 °C. Preços em reais, convertidos do peso argentino (simulado).',
    pontos: [
      { id: 'centro-civico', nome: 'Centro Cívico', tipo: 'centro', lat: -41.1335, lon: -71.3103 },
      {
        id: 'cerro-catedral',
        nome: 'Cerro Catedral (estação de esqui)',
        tipo: 'atracao',
        lat: -41.17,
        lon: -71.438,
      },
      {
        id: 'cerro-otto',
        nome: 'Cerro Otto (base do teleférico)',
        tipo: 'atracao',
        lat: -41.1385,
        lon: -71.336,
      },
      {
        id: 'puerto-panuelo',
        nome: 'Puerto Pañuelo (Llao Llao)',
        tipo: 'atracao',
        lat: -41.056,
        lon: -71.528,
      },
      {
        id: 'circuito-chico',
        nome: 'Mirante do Circuito Chico',
        tipo: 'atracao',
        lat: -41.06,
        lon: -71.53,
      },
      {
        id: 'terminal-bariloche',
        nome: 'Terminal de Ônibus de Bariloche',
        tipo: 'terminal',
        lat: -41.138,
        lon: -71.27,
      },
    ],
    atracoes: [
      {
        id: 'ski-cerro-catedral',
        nome: 'Passe de esqui de 1 dia no Cerro Catedral',
        pontoId: 'cerro-catedral',
        precoBase: 450,
        horarios: ['08:30', '10:00'],
        capacidade: 300,
        duracaoMin: 420,
      },
      {
        id: 'teleferico-cerro-otto',
        nome: 'Teleférico do Cerro Otto',
        pontoId: 'cerro-otto',
        precoBase: 120,
        horarios: ['10:00', '12:00', '14:00', '16:00'],
        capacidade: 60,
        duracaoMin: 90,
      },
      {
        id: 'navegacao-isla-victoria',
        nome: 'Navegação à Isla Victoria e Bosque de Arrayanes',
        pontoId: 'puerto-panuelo',
        precoBase: 300,
        horarios: ['09:30', '13:30'],
        capacidade: 120,
        duracaoMin: 360,
      },
    ],
  },
];

export function findDestino(id: string): Destino | undefined {
  return DESTINOS.find((d) => d.id === id);
}
