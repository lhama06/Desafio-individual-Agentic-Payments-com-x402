/**
 * Adicionar fundos (POST /fundos): só pelo botão do recibo, com valores fixos, até 0,50 USDC por
 * tarefa. O backend valida tudo de novo; aqui só se decide o que mostrar.
 */
import type { Lancamento } from './eventos';

export const VALORES_FUNDOS = ['0.10', '0.20'] as const;
export type ValorFundos = (typeof VALORES_FUNDOS)[number];

const atomico = (v: string) => {
  const [i = '0', f = ''] = v.split('.');
  return BigInt(i) * 1_000_000n + BigInt(f.padEnd(6, '0').slice(0, 6));
};

export function usdc(v: bigint): string {
  const x = v > 0n ? v : 0n;
  const frac = (x % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${String(x / 1_000_000n)}.${frac.padEnd(2, '0')}`;
}

/** Cada botão fica ativo só se o valor ainda cabe no limite máximo da tarefa. */
export function opcoesDeFundos(tetoUsdc: string, limiteMaximoUsdc: string) {
  const espaco = atomico(limiteMaximoUsdc) - atomico(tetoUsdc);
  return VALORES_FUNDOS.map((valor) => ({ valor, cabe: atomico(valor) <= espaco }));
}

/** Teto padrão (ou manual) sem os fundos do usuário. */
export function tetoBase(tetoUsdc: string, fundosUsdc: string | undefined): string {
  return usdc(atomico(tetoUsdc) - atomico(fundosUsdc ?? '0'));
}

/** Alguma consulta foi barrada porque o limite da tarefa não cobria o preço. */
export function bloqueadoPeloLimite(lancamentos: readonly Lancamento[] | undefined): boolean {
  return (lancamentos ?? []).some(
    (l) => l.status === 'bloqueado' && /saldo insuficiente|teto da tarefa/i.test(l.motivo ?? ''),
  );
}

export interface RespostaFundos {
  adicionadoUsdc: string;
  tetoUsdc: string;
  disponivelUsdc: string;
  fundosAdicionadosUsdc: string;
  limiteMaximoUsdc: string;
  repetido?: boolean;
}

const MENSAGENS: Record<string, string> = {
  limite_maximo: 'Esta tarefa já está no limite máximo de 0,50 USDC.',
  tarefa_nao_encontrada: 'Mande a primeira mensagem antes de adicionar fundos.',
  pedido_invalido: 'Valor não permitido. Use +0,10 ou +0,20 USDC.',
};

export function mensagemDeErroFundos(status: number, corpo: unknown): string {
  const erro = (corpo as { erro?: unknown } | null)?.erro;
  return (
    (typeof erro === 'string' ? MENSAGENS[erro] : undefined) ??
    `Não foi possível adicionar fundos (${String(status)}).`
  );
}

/** Aviso no chat: o agente lê o histórico e sabe que o limite mudou. */
export function textoDosFundos(r: RespostaFundos): string {
  return [
    `Fundos adicionados pelo botão do recibo: +${r.adicionadoUsdc} USDC (crédito simulado nesta demonstração).`,
    `- Novo limite desta tarefa: ${r.tetoUsdc} USDC, de no máximo ${r.limiteMaximoUsdc}. Saldo: ${r.disponivelUsdc} USDC.`,
    '- O que não for usado passa sozinho para a sua próxima tarefa.',
    '- Peça para continuar e eu faço as consultas que ficaram de fora.',
  ].join('\n');
}
