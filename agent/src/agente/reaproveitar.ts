/**
 * Reaproveitamento determinístico do que já foi comprado na tarefa (sem o modelo decidir):
 * - catálogo: comprado uma vez por destino, sem nº de hóspedes nem objetivo; o filtro por
 *   capacidade e a distância até o objetivo são calculados aqui, a partir das coordenadas.
 * - disponibilidade: cada opção vale para as mesmas datas e qualquer grupo que caiba nela
 *   (o preço não depende do nº de hóspedes); só as opções que faltam são compradas.
 */

type Obj = Record<string, unknown>;

export interface Ponto {
  id: string;
  nome: string;
  lat: number;
  lon: number;
}

const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Mesma fórmula do seller (haversine, em metros, linha reta). */
export function distanciaMetros(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(h)));
}

/** Pontos (praias, atrações) de um destino, vindos do /destinos grátis. */
export function pontosDoDestino(destinos: unknown, destino: string): Ponto[] {
  const lista = obj(destinos).destinos;
  if (!Array.isArray(lista)) return [];
  const d = lista.map(obj).find((x) => x.id === destino);
  const pontos = d?.pontos;
  return Array.isArray(pontos)
    ? pontos.map(obj).flatMap((p) => {
        const lat = num(p.lat);
        const lon = num(p.lon);
        return typeof p.id === 'string' &&
          typeof p.nome === 'string' &&
          lat !== undefined &&
          lon !== undefined
          ? [{ id: p.id, nome: p.nome, lat, lon }]
          : [];
      })
    : [];
}

function comDistancia(item: Obj, objetivo: Ponto | undefined, linhaReta: boolean): Obj {
  if (!objetivo) return item;
  const loc = obj(item.localizacao);
  const lat = num(loc.lat);
  const lon = num(loc.lon);
  if (lat === undefined || lon === undefined) return item;
  return {
    ...item,
    localizacao: {
      ...loc,
      objetivo: objetivo.nome,
      distancia_objetivo_m: distanciaMetros({ lat, lon }, objetivo),
      ...(linhaReta ? { distancia_tipo: 'linha-reta' } : {}),
    },
  };
}

/** Catálogo completo do destino → só quem cabe no grupo, com distância até o objetivo. */
export function derivarCatalogo(
  catalogo: unknown,
  filtro: { hospedes?: number | undefined; objetivo?: Ponto | undefined },
): unknown {
  const c = obj(catalogo);
  const itens = Array.isArray(c.hospedagens) ? c.hospedagens.map(obj) : [];
  return {
    ...c,
    hospedagens: itens
      .filter((h) => !filtro.hospedes || (num(h.capacidade) ?? 0) >= filtro.hospedes)
      .map((h) => comDistancia(h, filtro.objetivo, true)),
  };
}

/**
 * Item de disponibilidade já comprado que vale para este pedido: mesmas datas e, se disponível,
 * capacidade para o grupo. "Sem vagas" vale para qualquer grupo; "capacidade menor" não.
 */
export function itemReaproveitavel(
  item: unknown,
  pedido: { checkin: string; checkout: string; hospedes: number },
): boolean {
  const h = obj(item);
  const datas = obj(h.datas);
  if (
    h.encontrado !== true ||
    datas.checkin !== pedido.checkin ||
    datas.checkout !== pedido.checkout
  )
    return false;
  if (h.disponivel === true) {
    return (num(obj(h.estrutura).capacidade_max) ?? 0) >= pedido.hospedes;
  }
  return h.motivo_indisponivel === 'sem vagas nas datas';
}

/** Ajusta um item reaproveitado ao pedido atual (nº de hóspedes e objetivo). */
export function ajustarItem(item: unknown, hospedes: number, objetivo: Ponto | undefined): Obj {
  return comDistancia({ ...obj(item), hospedes }, objetivo, false);
}

/** Itens de disponibilidade de todas as compras da tarefa, do mais novo para o mais antigo. */
export function itensDeDisponibilidade(respostas: readonly unknown[]): Obj[] {
  return [...respostas].reverse().flatMap((r) => {
    const lista = obj(r).hospedagens;
    return Array.isArray(lista) ? lista.map(obj) : [];
  });
}
