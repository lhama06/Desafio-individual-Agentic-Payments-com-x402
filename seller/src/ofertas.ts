/**
 * Catálogo das rotas pagas. É a fonte única de preço e descrição: alimenta o middleware x402
 * e a rota gratuita /ofertas, então o que é anunciado é sempre o que é cobrado.
 */
export interface Oferta {
  rota: `GET /${string}`;
  modulo: 'nucleo' | 'hospedagem';
  papel: 'concorrente-barato' | 'concorrente-premium' | 'complementar';
  /** Preço por chamada, em USDC de teste. */
  precoUsdc: string;
  descricao: string;
  cobertura: string;
  atualizacao: string;
  parametros: Record<string, string>;
}

export const OFERTAS: readonly Oferta[] = [
  {
    rota: 'GET /agenda/cotacoes',
    modulo: 'nucleo',
    papel: 'concorrente-barato',
    precoUsdc: '0.01',
    descricao:
      'Sessões e preços de referência de atrações por data. Útil para comparar dias quando há flexibilidade. Não informa vagas.',
    cobertura: 'Destinos de /destinos, até 14 dias a partir de data_inicio.',
    atualizacao: 'Diária (06:00, horário de Brasília).',
    parametros: {
      destino:
        'id do destino (santos, florianopolis, rio-de-janeiro, campos-do-jordao, gramado, bariloche)',
      atracao: 'id da atração (ex.: passeio-de-barco)',
      data_inicio: 'AAAA-MM-DD',
      dias: '1 a 14 (padrão 7)',
    },
  },
  {
    rota: 'GET /bilheteria/cotacoes',
    modulo: 'nucleo',
    papel: 'concorrente-premium',
    precoUsdc: '0.03',
    descricao:
      'Preço final, horário e vagas por sessão no momento da consulta. Útil para um grupo que precisa de lugares hoje.',
    cobertura: 'Destinos de /destinos, qualquer data.',
    atualizacao: 'Tempo real (no momento da consulta).',
    parametros: {
      destino: 'id do destino',
      atracao: 'id da atração',
      data: 'AAAA-MM-DD',
      pessoas: '1 a 20',
    },
  },
  {
    rota: 'GET /mobilidade/tempo-de-trajeto',
    modulo: 'nucleo',
    papel: 'complementar',
    precoUsdc: '0.02',
    descricao:
      'Duração estimada do deslocamento entre dois pontos, por horário de saída e meio de transporte.',
    cobertura: 'Pontos de /destinos.',
    atualizacao: 'Modelo de trânsito por faixa horária.',
    parametros: {
      destino: 'id do destino',
      origem: 'id do ponto de origem',
      para: 'id do ponto de chegada',
      horario: 'HH:MM (saída)',
      modo: 'a-pe | carro | onibus',
    },
  },
  {
    rota: 'GET /hospedagem/catalogo',
    modulo: 'hospedagem',
    papel: 'concorrente-barato',
    precoUsdc: '0.01',
    descricao:
      'Hotéis, pousadas, chalés e apartamentos: diária média, capacidade, nota e distância em linha reta até o objetivo. Útil para dicas e triagem.',
    cobertura: 'Destinos de /destinos.',
    atualizacao: 'Diária (06:00, horário de Brasília).',
    parametros: {
      destino: 'id do destino',
      objetivo: 'id de um ponto de /destinos (opcional, ex.: praia-gonzaga)',
      hospedes: '1 a 20 (opcional, filtra por capacidade)',
    },
  },
  {
    rota: 'GET /hospedagem/disponibilidade',
    modulo: 'hospedagem',
    papel: 'concorrente-premium',
    precoUsdc: '0.03',
    descricao:
      'Para até 3 finalistas: disponibilidade nas datas, preço final com taxas, estrutura completa (quartos, camas, banheiros, cozinha, comodidades), avaliações com destaques, condições e fotos.',
    cobertura: 'Destinos de /destinos, até 14 noites.',
    atualizacao: 'Tempo real (no momento da consulta).',
    parametros: {
      destino: 'id do destino',
      ids: 'ids separados por vírgula (1 a 3)',
      checkin: 'AAAA-MM-DD',
      checkout: 'AAAA-MM-DD (depois do check-in, até 14 noites)',
      hospedes: '1 a 20',
      objetivo: 'id de um ponto de /destinos (opcional)',
    },
  },
];
