/**
 * Teto de gasto por tarefa. Só o backend cria e altera esta estrutura: nada que venha do chat
 * ou de argumentos do modelo chega aqui. Valores em unidades atômicas de USDC (6 casas).
 */

export const USDC_DECIMAIS = 6;
/** Limite absoluto por tarefa: 0,50 USDC (orientação do mentor). */
export const LIMITE_ABSOLUTO = 500_000n;

export function usdcParaAtomico(valor: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(valor)) throw new Error(`Valor USDC inválido: ${valor}`);
  const [inteiro = '0', frac = ''] = valor.split('.');
  return BigInt(inteiro) * 10n ** 6n + BigInt(frac.padEnd(USDC_DECIMAIS, '0'));
}

export function atomicoParaUsdc(valor: bigint): string {
  const inteiro = valor / 1_000_000n;
  const frac = (valor % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${inteiro}.${frac.padEnd(2, '0')}` : `${inteiro}.00`;
}

export interface Exigencia {
  network: string;
  asset: string;
  payTo: string;
  amount: string;
}

/**
 * `indeterminado`: o pagamento foi assinado e enviado, mas a resposta se perdeu (erro de rede).
 * Continua contando contra o teto até ser reconciliado pela transação: nunca se repete o pagamento.
 */
export type StatusLancamento =
  'reservado' | 'confirmado' | 'liberado' | 'bloqueado' | 'indeterminado';

export interface Lancamento {
  id: number;
  recurso: string;
  valor: bigint;
  status: StatusLancamento;
  motivo?: string;
  transacao?: string;
  em: Date;
}

export interface OrcamentoConfig {
  teto: bigint;
  rede: string;
  ativo: string;
  /** Recebedores permitidos (endereços dos sellers conhecidos). */
  recebedores: string[];
  /** Já usado nesta tarefa em mensagens anteriores (confirmado ou indeterminado), vindo do registro. */
  gastoAnterior?: bigint;
  /** Preço anunciado por rota (unidades atômicas). Se existir, a exigência do 402 precisa bater. */
  precos?: Readonly<Record<string, bigint>>;
  agora?: () => Date;
}

/** Caminho da rota a partir da URL do recurso (sem query). */
export function rotaDoRecurso(recurso: string): string {
  try {
    return new URL(recurso).pathname.replace(/^\/v1(?=\/)/, '');
  } catch {
    return recurso.split('?')[0] ?? recurso;
  }
}

export type Decisao = { ok: true; reservaId: number } | { ok: false; motivo: string };

export class Orcamento {
  readonly teto: bigint;
  private readonly cfg: OrcamentoConfig;
  private readonly lancamentos: Lancamento[] = [];

  constructor(cfg: OrcamentoConfig) {
    if (cfg.teto < 0n) throw new Error('O teto não pode ser negativo');
    if (cfg.teto > LIMITE_ABSOLUTO) {
      throw new Error(
        `O teto passa do limite absoluto de ${atomicoParaUsdc(LIMITE_ABSOLUTO)} USDC`,
      );
    }
    if ((cfg.gastoAnterior ?? 0n) < 0n) throw new Error('O gasto anterior não pode ser negativo');
    this.teto = cfg.teto;
    this.cfg = cfg;
  }

  private soma(status: StatusLancamento): bigint {
    return this.lancamentos.filter((l) => l.status === status).reduce((t, l) => t + l.valor, 0n);
  }

  get gasto(): bigint {
    return this.soma('confirmado');
  }

  get reservado(): bigint {
    return this.soma('reservado');
  }

  get indeterminado(): bigint {
    return this.soma('indeterminado');
  }

  /** Saldo = teto − usado antes − confirmados − reservas − indeterminados (nunca negativo). */
  get disponivel(): bigint {
    const resto =
      this.teto - (this.cfg.gastoAnterior ?? 0n) - this.gasto - this.reservado - this.indeterminado;
    return resto > 0n ? resto : 0n;
  }

  get extrato(): readonly Lancamento[] {
    return this.lancamentos;
  }

  private registrar(l: Omit<Lancamento, 'id' | 'em'>): Lancamento {
    const novo = {
      ...l,
      id: this.lancamentos.length + 1,
      em: (this.cfg.agora ?? (() => new Date()))(),
    };
    this.lancamentos.push(novo);
    return novo;
  }

  /**
   * Valida rede, ativo, destinatário e valor ANTES da assinatura. Se tudo estiver certo,
   * reserva o valor; senão registra o bloqueio e devolve o motivo.
   */
  reservar(recurso: string, e: Exigencia): Decisao {
    let valor: bigint;
    try {
      valor = BigInt(e.amount);
    } catch {
      valor = -1n;
    }
    const bloquear = (motivo: string): Decisao => {
      this.registrar({ recurso, valor: valor < 0n ? 0n : valor, status: 'bloqueado', motivo });
      return { ok: false, motivo };
    };
    if (valor <= 0n) return bloquear('valor inválido');
    if (e.network !== this.cfg.rede) return bloquear(`rede não permitida: ${e.network}`);
    if (e.asset.toLowerCase() !== this.cfg.ativo.toLowerCase()) {
      return bloquear(`ativo não permitido: ${e.asset}`);
    }
    const recebedores = this.cfg.recebedores.map((r) => r.toLowerCase());
    if (!recebedores.includes(e.payTo.toLowerCase())) {
      return bloquear(`destinatário fora da lista permitida: ${e.payTo}`);
    }
    if (this.cfg.precos) {
      const esperado = this.cfg.precos[rotaDoRecurso(recurso)];
      if (esperado === undefined) return bloquear('rota sem preço anunciado');
      if (valor !== esperado) {
        return bloquear(
          `valor ${atomicoParaUsdc(valor)} diferente do preço anunciado ${atomicoParaUsdc(esperado)} USDC`,
        );
      }
    }
    if (valor > this.disponivel) {
      return bloquear(
        `saldo insuficiente: custa ${atomicoParaUsdc(valor)}, disponível ${atomicoParaUsdc(this.disponivel)} USDC`,
      );
    }
    return { ok: true, reservaId: this.registrar({ recurso, valor, status: 'reservado' }).id };
  }

  confirmar(reservaId: number, transacao: string): void {
    const l = this.pendente(reservaId);
    l.status = 'confirmado';
    l.transacao = transacao;
  }

  liberar(reservaId: number, motivo: string): void {
    const l = this.pendente(reservaId);
    l.status = 'liberado';
    l.motivo = motivo;
  }

  /** Resposta perdida depois do envio: mantém o valor contado até a reconciliação. */
  marcarIndeterminado(reservaId: number, motivo: string): void {
    const l = this.pendente(reservaId);
    l.status = 'indeterminado';
    l.motivo = motivo;
  }

  private pendente(id: number): Lancamento {
    const l = this.lancamentos.find((x) => x.id === id);
    if (l?.status !== 'reservado') throw new Error(`Reserva ${id} não está pendente`);
    return l;
  }
}
