/**
 * Ofertas que podem virar reserva simulada: só itens que o agente comprou nesta tarefa
 * (`/hospedagem/disponibilidade`, disponíveis). A Lambda de reservas confere o pedido do
 * usuário contra esta lista e recalcula o preço antes de aceitar.
 */
import { z } from 'zod';

export interface OfertaReservavel {
  tipo: 'hospedagem';
  id: string;
  destino: string;
  checkin: string;
  checkout: string;
  hospedes: number;
  totalBrl: number;
}

const disponibilidadeSchema = z.object({
  destino: z.string(),
  hospedagens: z.array(
    z.looseObject({
      id: z.string(),
      encontrado: z.boolean(),
      disponivel: z.boolean().optional(),
      datas: z.object({ checkin: z.string(), checkout: z.string() }).optional(),
      hospedes: z.number().int().positive().optional(),
      preco: z.object({ total: z.number().nonnegative() }).optional(),
    }),
  ),
});

export function ofertasDaDisponibilidade(dados: unknown): OfertaReservavel[] {
  const r = disponibilidadeSchema.safeParse(dados);
  if (!r.success) return [];
  return r.data.hospedagens.flatMap((h) =>
    h.encontrado && h.disponivel && h.datas && h.hospedes && h.preco
      ? [
          {
            tipo: 'hospedagem' as const,
            id: h.id,
            destino: r.data.destino,
            checkin: h.datas.checkin,
            checkout: h.datas.checkout,
            hospedes: h.hospedes,
            totalBrl: h.preco.total,
          },
        ]
      : [],
  );
}
