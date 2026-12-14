/**
 * Reserva simulada (POST /reservas). O x402 paga a informação; a reserva em si é fictícia.
 * Regras (especificação 3.4): só itens que o agente consultou nesta tarefa, preço e
 * disponibilidade conferidos de novo, e só pelo botão da interface (token Cognito).
 */
import { z } from 'zod';
import { findDestino } from '../data/destinos.js';
import {
  disponibilidadeHospedagem,
  politicaCancelamento,
  type PoliticaCancelamento,
} from '../data/hospedagens.js';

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
  /** O usuário viu o aviso de que já há reserva ativa nessas datas e confirmou (ex.: 2 unidades). */
  confirmarDatasRepetidas: z.boolean().optional(),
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
  /** Ausente em reservas antigas. */
  diariaMediaBrl?: number;
  /** Ausente em reservas antigas (antes da política estruturada). */
  politica?: PoliticaCancelamento;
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
      diariaMediaBrl: atual.preco.diaria_media,
      politica: atual.condicoes.politica_cancelamento,
    });
  }
  const totalBrl = itens.reduce((t, i) => t + centavos(i.totalBrl), 0) / 100;
  return { ok: true, itens, totalBrl };
}

/** Reserva gravada na tarefa (POST /reservas) e, depois, o cancelamento. */
export interface ReservaGravada {
  reservaId: string;
  codigo: string;
  itens: ItemReservado[];
  totalBrl: number;
  confirmadaEm: string;
  cancelamento?: Cancelamento;
}

export interface Cancelamento {
  canceladaEm: string;
  horasAntesDoCheckin: number;
  dentroDoPrazoGratis: boolean;
  multaBrl: number;
  reembolsoBrl: number;
  politica: string;
}

/** Check-in às 14:00 no horário de São Paulo (as diárias seguem o fuso do destino de vitrine). */
const inicioCheckin = (checkin: string) => Date.parse(`${checkin}T14:00:00-03:00`);

/** Reservas ativas cujas datas se sobrepõem às do pedido (aviso, não bloqueio: o grupo pode querer 2 unidades). */
export function datasRepetidas(
  pedido: PedidoReserva,
  reservas: readonly ReservaGravada[],
): { codigo: string; nome: string; checkin: string; checkout: string }[] {
  return reservas.flatMap((r) =>
    r.cancelamento
      ? []
      : r.itens
          .filter((i) => pedido.itens.some((p) => p.checkin < i.checkout && i.checkin < p.checkout))
          .map((i) => ({
            codigo: r.codigo,
            nome: i.nome,
            checkin: i.checkin,
            checkout: i.checkout,
          })),
  );
}

/**
 * Multa e reembolso pela política de cada item. Antes do prazo, grátis; depois, multa de diárias ou
 * percentual do total; depois do check-in não dá para cancelar.
 */
export function calcularCancelamento(
  reserva: ReservaGravada,
  agora: Date,
): { ok: true; cancelamento: Cancelamento } | { ok: false; erro: string } {
  let multa = 0;
  let horasMin = Infinity;
  let gratis = true;
  for (const item of reserva.itens) {
    const horas = (inicioCheckin(item.checkin) - agora.getTime()) / 3_600_000;
    if (horas <= 0) return { ok: false, erro: 'checkin_ja_passou' };
    horasMin = Math.min(horasMin, horas);
    // Reservas gravadas antes da política estruturada usam a política padrão.
    const politica = item.politica ?? politicaCancelamento('');
    if (horas < politica.gratis_ate_horas) {
      gratis = false;
      const m = politica.multa;
      multa +=
        m.tipo === 'diarias'
          ? centavos(item.diariaMediaBrl ?? item.totalBrl) * m.quantidade
          : Math.round((centavos(item.totalBrl) * m.valor) / 100);
    }
  }
  const multaBrl = Math.min(multa, centavos(reserva.totalBrl)) / 100;
  return {
    ok: true,
    cancelamento: {
      canceladaEm: agora.toISOString(),
      horasAntesDoCheckin: Math.floor(horasMin),
      dentroDoPrazoGratis: gratis,
      multaBrl,
      reembolsoBrl: (centavos(reserva.totalBrl) - Math.round(multaBrl * 100)) / 100,
      politica: reserva.itens
        .map((i) => `${i.nome}: ${(i.politica ?? politicaCancelamento('')).texto}`)
        .join('; '),
    },
  };
}
