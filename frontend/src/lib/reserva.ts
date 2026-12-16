/**
 * Escopo da reserva (especificação 3.4). Nesta versão só a hospedagem é reservável; o transporte
 * aparece no seletor como próximo passo, sem ação.
 */
import type { FichaHospedagem } from './fichas';

export type Escopo = 'hospedagem' | 'transporte' | 'ambos';

export const ESCOPOS: readonly { valor: Escopo; rotulo: string; disponivel: boolean }[] = [
  { valor: 'ambos', rotulo: 'Hospedagem + transporte', disponivel: false },
  { valor: 'hospedagem', rotulo: 'Só hospedagem', disponivel: true },
  { valor: 'transporte', rotulo: 'Só transporte', disponivel: false },
];

export function fraseDoEscopo(escopo: Escopo, ficha: FichaHospedagem): string {
  if (escopo === 'hospedagem')
    return `Entendi que você quer reservar só a hospedagem: ${ficha.nome}.`;
  return 'A reserva de transporte entra na próxima versão. Escolha "Só hospedagem" para seguir.';
}

export function corpoReserva(
  tarefaId: string,
  reservaId: string,
  escopo: Escopo,
  ficha: FichaHospedagem,
  confirmarDatasRepetidas = false,
) {
  if (!ficha.reservavel) throw new Error('Esta opção não pode ser reservada.');
  return {
    tarefaId,
    reservaId,
    escopo,
    itens: [{ tipo: 'hospedagem' as const, ...ficha.reservavel }],
    ...(confirmarDatasRepetidas ? { confirmarDatasRepetidas: true } : {}),
  };
}

/** Reserva ativa nas mesmas datas (o servidor avisa e pede confirmação, sem bloquear). */
export interface DataRepetida {
  codigo: string;
  nome: string;
  checkin: string;
  checkout: string;
}

export function datasRepetidas(corpo: unknown): DataRepetida[] | undefined {
  const c = corpo as { erro?: unknown; detalhes?: unknown } | null;
  return c?.erro === 'datas_ja_reservadas' && Array.isArray(c.detalhes)
    ? (c.detalhes as DataRepetida[])
    : undefined;
}

export interface Cancelamento {
  horasAntesDoCheckin: number;
  dentroDoPrazoGratis: boolean;
  multaBrl: number;
  reembolsoBrl: number;
  politica: string;
}

const reais = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });

const antecedencia = (horas: number) =>
  horas >= 48 ? `${String(Math.floor(horas / 24))} dias` : `${String(horas)} h`;

/** Mensagem do chat depois da reserva: o agente lê o histórico e sabe o que está reservado. */
export function textoDaReserva(codigo: string, ficha: FichaHospedagem, totalBrl?: number): string {
  const r = ficha.reservavel;
  return [
    `Reserva simulada confirmada: ${ficha.nome}, código ${codigo}.`,
    ...(r ? [`- ${r.checkin} a ${r.checkout}, ${String(r.hospedes)} hóspede(s).`] : []),
    ...(totalBrl !== undefined ? [`- Total: ${reais(totalBrl)} (com taxas).`] : []),
    ...(ficha.condicoes ? [`- Cancelamento: ${ficha.condicoes.cancelamento}.`] : []),
    '- Para cancelar, use o botão Cancelar reserva na ficha.',
  ].join('\n');
}

/** Mensagem do chat depois do cancelamento: multa, reembolso e o que não é reembolsado. */
export function textoDoCancelamento(codigo: string, nome: string, c: Cancelamento): string {
  return [
    `Reserva ${codigo} (${nome}) cancelada.`,
    `- Política: ${c.politica}.`,
    c.dentroDoPrazoGratis
      ? `- Sem multa: o cancelamento foi feito ${antecedencia(c.horasAntesDoCheckin)} antes do check-in, dentro do prazo grátis.`
      : `- Multa de ${reais(c.multaBrl)}: o cancelamento foi feito ${antecedencia(c.horasAntesDoCheckin)} antes do check-in, fora do prazo grátis.`,
    `- Reembolso: ${reais(c.reembolsoBrl)}, pelo mesmo meio de pagamento. Nesta demonstração a reserva é simulada e nada foi cobrado.`,
    '- As consultas pagas com x402 não são reembolsadas, porque a informação já foi entregue.',
    '- As datas ficaram livres: você pode reservar outra opção.',
  ].join('\n');
}

const MENSAGENS: Record<string, string> = {
  item_nao_consultado:
    'Esta opção não foi consultada nesta tarefa. Peça ao agente para verificá-la.',
  preco_mudou: 'O preço mudou desde a consulta. Peça ao agente para consultar de novo.',
  indisponivel: 'A opção ficou indisponível para essas datas.',
  escopo_indisponivel: 'Nesta versão só a hospedagem pode ser reservada.',
  reserva_ja_registrada: 'Esta reserva já foi confirmada.',
  item_ja_reservado: 'Esta opção já foi reservada nesta tarefa.',
  tarefa_nao_encontrada: 'Tarefa não encontrada. Comece uma nova tarefa.',
  reserva_nao_encontrada: 'Reserva não encontrada nesta tarefa.',
  cenario_desatualizado:
    'Esta ficha é de um cenário anterior (datas ou nº de pessoas mudaram). Peça ao agente as opções atualizadas.',
  checkin_ja_passou: 'O check-in já passou: esta reserva não pode mais ser cancelada.',
  cancelamento_concorrente: 'A reserva acabou de ser alterada. Tente de novo.',
};

export function mensagemDeErro(status: number, corpo: unknown): string {
  const erro = (corpo as { erro?: unknown } | null)?.erro;
  const conhecida = typeof erro === 'string' ? MENSAGENS[erro] : undefined;
  return conhecida ?? `Não foi possível reservar (${String(status)}).`;
}
