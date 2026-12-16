import { z } from 'zod';
import { LIMITE_ABSOLUTO } from '../pagamento/orcamento.js';

/**
 * Pedido estruturado que o modelo extrai da conversa. É a partir DELE (e não do texto livre)
 * que o código decide o teto e quais consultas cada modo pode comprar.
 */
export const MODOS = ['dicas', 'planejar', 'guia_local'] as const;
export type Modo = (typeof MODOS)[number];

const data = z.iso.date();

/** Comodidades que o seller informa no catálogo e na disponibilidade. */
export const COMODIDADES = [
  'ar-condicionado',
  'wifi',
  'estacionamento',
  'piscina',
  'churrasqueira',
  'roupa-de-cama',
  'aceita-pets',
  'acessivel',
] as const;

export const pedidoSchema = z.object({
  modo: z
    .enum(MODOS)
    .describe(
      'dicas = quer ideias gerais, sem data/local fechados; planejar = destino e datas definidos, quer o plano completo; guia_local = está no destino agora e quer o que fazer hoje',
    ),
  destino: z.string().describe('id do destino em /destinos, ex.: santos'),
  pessoas: z.number().int().min(1).max(20).optional(),
  checkin: data.optional(),
  checkout: data.optional(),
  /** Ponto que importa para a distância, ex.: praia-gonzaga. */
  objetivo: z.string().optional(),
  /** Onde o usuário está agora (modo guia_local), id de um ponto. */
  local_atual: z.string().optional(),
  quer_hospedagem: z.boolean().default(false),
  requisitos: z
    .array(z.enum(COMODIDADES))
    .max(COMODIDADES.length)
    .optional()
    .describe(
      'comodidades obrigatórias que o usuário pediu (garagem/vaga = estacionamento; pet = aceita-pets)',
    ),
  quer_atracoes: z.boolean().default(false),
});

export type Pedido = z.infer<typeof pedidoSchema>;

/** Rotas pagas que cada modo pode comprar. Regra de produto aplicada pelo código. */
export const ROTAS_POR_MODO: Record<Modo, readonly string[]> = {
  dicas: ['/agenda/cotacoes', '/hospedagem/catalogo'],
  planejar: [
    '/agenda/cotacoes',
    '/bilheteria/cotacoes',
    '/mobilidade/tempo-de-trajeto',
    '/hospedagem/catalogo',
    '/hospedagem/disponibilidade',
  ],
  guia_local: ['/agenda/cotacoes', '/bilheteria/cotacoes', '/mobilidade/tempo-de-trajeto'],
};

/** Incrementos da seção 4.1 da especificação, em unidades atômicas de USDC. */
const BASE = 20_000n;
const INCREMENTOS = {
  hospedagem: 40_000n, // catálogo + disponibilidade dos finalistas
  atracoes: 30_000n, // agenda ou bilheteria
  trajetos: 20_000n, // mobilidade
} as const;

export interface CalculoTeto {
  teto: bigint;
  itens: { item: string; valor: bigint }[];
  origem: 'calculado' | 'manual' | 'padrao';
  /** Com teto padrão: o valor que a tabela de complexidade sugeriria (só informativo). */
  sugerido?: bigint;
}

/**
 * Teto da tarefa. Se houver teto manual (Opções avançadas/CLI), ele vale. Senão vale o teto padrão
 * do backend: como o pedido é preenchido pelo modelo, nada que ele preencha escolhe o teto
 * (enunciado). A tabela de complexidade só gera uma sugestão informativa. Nunca passa de 0,50 USDC.
 * Sem teto padrão (KPI e testes), vale o cálculo pela tabela.
 */
export function calcularTeto(
  pedido: Pedido,
  tetoManual?: bigint,
  tetoPadrao?: bigint,
): CalculoTeto {
  if (tetoManual !== undefined) {
    if (tetoManual < 0n || tetoManual > LIMITE_ABSOLUTO) {
      throw new Error('Teto manual fora do intervalo de 0 a 0,50 USDC');
    }
    return {
      teto: tetoManual,
      itens: [{ item: 'teto manual', valor: tetoManual }],
      origem: 'manual',
    };
  }
  const itens: { item: string; valor: bigint }[] = [{ item: 'base', valor: BASE }];
  if (pedido.modo === 'dicas') {
    // Dicas só usam consultas baratas: uma de hospedagem e uma de agenda, no máximo.
    itens.push({ item: 'consultas baratas', valor: 20_000n });
  } else {
    const hospedagem = pedido.modo === 'planejar' && pedido.quer_hospedagem;
    const atracoes = pedido.quer_atracoes || pedido.modo === 'guia_local';
    if (hospedagem) itens.push({ item: 'hospedagem', valor: INCREMENTOS.hospedagem });
    if (atracoes) itens.push({ item: 'atrações', valor: INCREMENTOS.atracoes });
    if (atracoes || hospedagem) itens.push({ item: 'trajetos', valor: INCREMENTOS.trajetos });
  }
  const soma = itens.reduce((t, i) => t + i.valor, 0n);
  const calculado = soma > LIMITE_ABSOLUTO ? LIMITE_ABSOLUTO : soma;
  if (tetoPadrao !== undefined) {
    if (tetoPadrao < 0n || tetoPadrao > LIMITE_ABSOLUTO) {
      throw new Error('Teto padrão fora do intervalo de 0 a 0,50 USDC');
    }
    return {
      teto: tetoPadrao,
      itens: [{ item: 'teto padrão do sistema', valor: tetoPadrao }],
      origem: 'padrao',
      sugerido: calculado,
    };
  }
  return { teto: calculado, itens, origem: 'calculado' };
}
