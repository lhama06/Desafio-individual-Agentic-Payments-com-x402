/**
 * Reserva simulada (POST /reservas). O x402 paga a informação; a reserva em si é fictícia.
 * Regras (especificação 3.4): só itens que o agente consultou nesta tarefa, preço e
 * disponibilidade conferidos de novo, e só pelo botão da interface (token Cognito).
 */
import { z } from 'zod';
import { findDestino } from '../data/destinos.js';
import { disponibilidadeHospedagem } from '../data/hospedagens.js';

export const pedidoReservaSchema = z.object({
  tarefaId: z.uuid(),
  reservaId: z.uuid(),
  escopo: z.enum(['hospedagem', 'transporte', 'ambos']),
  itens: z
    .array(
      z.object({
        tipo: z.literal('hospedagem'),
        id: z.string().min(1).max(80),
        checkin: z.iso.date(),
        checkout: z.iso.date(),
        hospedes: z.number().int().min(1).max(20),
      }),
    )
    .min(1)
    .max(3),
});
export type PedidoReserva = z.infer<typeof pedidoReservaSchema>;

/** Oferta gravada pelo agente na tarefa (agent/src/agente/ofertas-reserva.ts). */
export interface OfertaReservavel {
  tipo: 'hospedagem';
  id: string;
  destino: string;
  checkin: string;
  checkout: string;
  hospedes: number;
  totalBrl: number;
}

export interface ItemReservado {
  tipo: 'hospedagem';
  id: string;
  nome: string;
  destino: string;
  checkin: string;
  checkout: string;
  hospedes: number;
  totalBrl: number;
}

export type Avaliacao =
  | { ok: true; itens: ItemReservado[]; totalBrl: number }
  | { ok: false; status: number; erro: string; detalhes?: unknown };

const centavos = (v: number) => Math.round(v * 100);

export function avaliarReserva(
  pedido: PedidoReserva,
  ofertas: readonly OfertaReservavel[],
  agora: Date,
): Avaliacao {
  if (pedido.escopo !== 'hospedagem') {
    return {
      ok: false,
      status: 422,
      erro: 'escopo_indisponivel',
      detalhes: 'Nesta versão só a hospedagem pode ser reservada; transporte é o próximo passo.',
    };
  }
  const itens: ItemReservado[] = [];
  for (const pedido_ of pedido.itens) {
    const oferta = ofertas.find(
      (o) =>
        o.id === pedido_.id &&
        o.checkin === pedido_.checkin &&
        o.checkout === pedido_.checkout &&
        o.hospedes === pedido_.hospedes,
    );
    if (!oferta) {
      return { ok: false, status: 403, erro: 'item_nao_consultado', detalhes: pedido_.id };
    }
    const destino = findDestino(oferta.destino);
    const atual = destino
      ? disponibilidadeHospedagem(
          {
            destino,
            ids: [oferta.id],
            checkin: oferta.checkin,
            checkout: oferta.checkout,
            hospedes: oferta.hospedes,
          },
          agora,
          '',
        ).hospedagens[0]
      : undefined;
    if (!atual || !('disponivel' in atual) || !atual.disponivel) {
      return { ok: false, status: 409, erro: 'indisponivel', detalhes: oferta.id };
    }
    if (centavos(atual.preco.total) !== centavos(oferta.totalBrl)) {
      return {
        ok: false,
        status: 409,
        erro: 'preco_mudou',
        detalhes: { id: oferta.id, anterior: oferta.totalBrl, atual: atual.preco.total },
      };
    }
    itens.push({
      tipo: 'hospedagem',
      id: oferta.id,
      nome: atual.nome,
      destino: oferta.destino,
      checkin: oferta.checkin,
      checkout: oferta.checkout,
      hospedes: oferta.hospedes,
      totalBrl: atual.preco.total,
    });
  }
  const totalBrl = itens.reduce((t, i) => t + centavos(i.totalBrl), 0) / 100;
  return { ok: true, itens, totalBrl };
}
