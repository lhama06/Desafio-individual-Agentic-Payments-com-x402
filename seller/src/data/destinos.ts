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
  moeda: string;
  fuso: string;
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
    fuso: 'America/Sao_Paulo',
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
];

export function findDestino(id: string): Destino | undefined {
  return DESTINOS.find((d) => d.id === id);
}
