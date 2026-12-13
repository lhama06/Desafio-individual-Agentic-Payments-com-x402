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
) {
  if (!ficha.reservavel) throw new Error('Esta opção não pode ser reservada.');
  return {
    tarefaId,
    reservaId,
    escopo,
    itens: [{ tipo: 'hospedagem' as const, ...ficha.reservavel }],
  };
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
};

export function mensagemDeErro(status: number, corpo: unknown): string {
  const erro = (corpo as { erro?: unknown } | null)?.erro;
  const conhecida = typeof erro === 'string' ? MENSAGENS[erro] : undefined;
  return conhecida ?? `Não foi possível reservar (${String(status)}).`;
}
