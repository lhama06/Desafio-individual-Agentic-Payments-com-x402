/**
 * Transforma os dados comprados pelo agente em fichas individuais (uma por opção), como pedido na
 * especificação (seção 3.3). Os dados vêm do seller; aqui só se escolhe o que mostrar.
 * Tudo é lido de forma defensiva: um campo ausente some da ficha, não quebra a tela.
 */
export interface Foto {
  url: string;
  legenda: string;
}

export interface FichaHospedagem {
  tipo: 'hospedagem';
  chave: string;
  nome: string;
  categoria: string;
  /** Catálogo (barato) não confirma disponibilidade nem estrutura; disponibilidade (premium) sim. */
  completa: boolean;
  disponivel?: boolean;
  motivoIndisponivel?: string;
  precoTotal?: number;
  diaria?: number;
  noites?: number;
  distancia?: { objetivo: string; metros: number; linhaReta: boolean };
  estrutura?: {
    unidade?: string;
    quartos: number;
    banheiros: number;
    camas: string[];
    cozinha: string;
    comodidades: string[];
  };
  nota?: number;
  totalAvaliacoes?: number;
  destaques: string[];
  condicoes?: { checkin: string; checkout: string; cancelamento: string };
  fotos: Foto[];
  fonteUrl?: string;
  /** Só em fichas completas e disponíveis: o que vai no POST /reservas. */
  reservavel?: { id: string; checkin: string; checkout: string; hospedes: number };
}

export interface FichaSimples {
  tipo: 'atracao' | 'trajeto';
  chave: string;
  titulo: string;
  linhas: string[];
}

export type Ficha = FichaHospedagem | FichaSimples;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texto = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const numero = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

const MODOS_TRAJETO: Record<string, string> = {
  'a-pe': 'A pé',
  carro: 'De carro',
  onibus: 'De ônibus',
};

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function fotos(v: unknown): Foto[] {
  return lista(v).flatMap((f) => {
    const url = texto(obj(f).url);
    return url ? [{ url, legenda: texto(obj(f).legenda) ?? '' }] : [];
  });
}

function hospedagem(h: Obj, completa: boolean, sellerUrl: string): FichaHospedagem | undefined {
  const id = texto(h.id);
  const nome = texto(h.nome);
  if (!id || !nome || h.encontrado === false) return undefined;
  const loc = obj(h.localizacao);
  const preco = obj(h.preco);
  const est = obj(h.estrutura);
  const aval = obj(h.avaliacoes);
  const cond = obj(h.condicoes);
  const metros = numero(loc.distancia_objetivo_m);
  const fonte = texto(obj(h.fonte).url);
  const ficha: FichaHospedagem = {
    tipo: 'hospedagem',
    chave: `${completa ? 'disp' : 'cat'}-${id}`,
    nome,
    categoria: texto(h.tipo) ?? 'hospedagem',
    completa,
    destaques: lista(aval.destaques).flatMap((d) => (texto(d) ? [String(d)] : [])),
    fotos: completa ? fotos(h.fotos) : fotos([h.foto_capa]),
  };
  if (typeof h.disponivel === 'boolean') ficha.disponivel = h.disponivel;
  const motivo = texto(h.motivo_indisponivel);
  if (motivo) ficha.motivoIndisponivel = motivo;
  const total = numero(preco.total);
  if (total !== undefined) ficha.precoTotal = total;
  const diaria = numero(preco.diaria_media) ?? numero(h.diaria_media);
  if (diaria !== undefined) ficha.diaria = diaria;
  const noites = numero(obj(h.datas).noites);
  if (noites !== undefined) ficha.noites = noites;
  const objetivo = texto(loc.objetivo);
  if (objetivo && metros !== undefined) {
    ficha.distancia = { objetivo, metros, linhaReta: loc.distancia_tipo === 'linha-reta' };
  }
  if (numero(est.quartos) !== undefined) {
    const unidade = texto(est.unidade);
    ficha.estrutura = {
      ...(unidade ? { unidade } : {}),
      quartos: numero(est.quartos) ?? 0,
      banheiros: numero(est.banheiros) ?? 0,
      camas: lista(est.camas).map((c) => `${String(obj(c).qtd)} de ${String(obj(c).tipo)}`),
      cozinha: texto(obj(est.cozinha).tipo) ?? 'não informada',
      comodidades: lista(est.comodidades).map(String),
    };
  }
  const nota = numero(aval.nota);
  if (nota !== undefined) ficha.nota = nota;
  const qtd = numero(aval.total);
  if (qtd !== undefined) ficha.totalAvaliacoes = qtd;
  const checkin = texto(cond.checkin);
  if (checkin) {
    ficha.condicoes = {
      checkin,
      checkout: texto(cond.checkout) ?? '',
      cancelamento: texto(cond.cancelamento) ?? '',
    };
  }
  if (fonte) ficha.fonteUrl = fonte.startsWith('/') ? `${sellerUrl}${fonte}` : fonte;
  const datas = obj(h.datas);
  const entrada = texto(datas.checkin);
  const saida = texto(datas.checkout);
  const hospedes = numero(h.hospedes);
  if (completa && ficha.disponivel && entrada && saida && hospedes && total !== undefined) {
    ficha.reservavel = { id, checkin: entrada, checkout: saida, hospedes };
  }
  return ficha;
}

export function montarFichas(
  compras: readonly { rota: string; dados: unknown }[],
  sellerUrl: string,
): Ficha[] {
  const fichas: Ficha[] = [];
  compras.forEach((c, i) => {
    const d = obj(c.dados);
    if (c.rota === '/hospedagem/disponibilidade' || c.rota === '/hospedagem/catalogo') {
      const completa = c.rota === '/hospedagem/disponibilidade';
      for (const h of lista(d.hospedagens)) {
        const f = hospedagem(obj(h), completa, sellerUrl);
        if (f) fichas.push(f);
      }
    } else if (c.rota === '/agenda/cotacoes') {
      fichas.push({
        tipo: 'atracao',
        chave: `agenda-${i}`,
        titulo: texto(obj(d.atracao).nome) ?? 'Atração',
        linhas: lista(d.dias).map((x) => {
          const dia = obj(x);
          const preco = numero(dia.preco_referencia_pessoa);
          return `${String(dia.data)}: ${preco !== undefined ? brl(preco) : '?'} por pessoa · ${lista(dia.sessoes).join(', ')}`;
        }),
      });
    } else if (c.rota === '/bilheteria/cotacoes') {
      fichas.push({
        tipo: 'atracao',
        chave: `bilheteria-${i}`,
        titulo: `${texto(obj(d.atracao).nome) ?? 'Atração'} · ${texto(d.data) ?? ''}`,
        linhas: lista(d.sessoes).map((x) => {
          const s = obj(x);
          const total = numero(s.preco_total_grupo);
          return `${String(s.horario)}: ${String(s.status)}, ${String(s.vagas)} vagas${total !== undefined ? ` · ${brl(total)} o grupo` : ''}`;
        }),
      });
    } else if (c.rota === '/mobilidade/tempo-de-trajeto') {
      fichas.push({
        tipo: 'trajeto',
        chave: `trajeto-${i}`,
        titulo: `${texto(obj(d.origem).nome) ?? '?'} → ${texto(obj(d.para).nome) ?? '?'}`,
        linhas: [
          `${MODOS_TRAJETO[String(d.modo)] ?? String(d.modo)}: ${String(d.duracao_min)} min, ${String(d.distancia_km)} km`,
          ...(d.horario_pico ? ['Horário de pico: trânsito mais lento'] : []),
        ],
      });
    }
  });
  return semRepetidas(fichas);
}

/**
 * Uma hospedagem consultada nas duas rotas aparece uma vez só, na versão completa. As completas vêm
 * primeiro (são os finalistas); as do catálogo ficam depois, como outras opções.
 */
function semRepetidas(fichas: Ficha[]): Ficha[] {
  const completas = new Set(
    fichas.flatMap((f) => (f.tipo === 'hospedagem' && f.completa ? [f.chave.slice(5)] : [])),
  );
  const vistas = new Set<string>();
  const resto = fichas.filter((f) => {
    if (f.tipo !== 'hospedagem') return true;
    if (!f.completa && completas.has(f.chave.slice(4))) return false;
    if (vistas.has(f.chave)) return false;
    vistas.add(f.chave);
    return true;
  });
  const hosp = (f: Ficha) => (f.tipo === 'hospedagem' ? (f.completa ? 0 : 1) : 2);
  return resto
    .map((f, i) => ({ f, i }))
    .sort((a, b) => hosp(a.f) - hosp(b.f) || a.i - b.i)
    .map((x) => x.f);
}

/**
 * Hospedagens na ordem em que a resposta do agente as cita (a recomendada primeiro). As não citadas
 * mantêm a ordem original, depois das citadas; fichas de outros tipos ficam no fim.
 */
export function ordenarPelaResposta(fichas: readonly Ficha[], resposta: string): Ficha[] {
  const texto = resposta.toLocaleLowerCase('pt-BR');
  const posicao = (f: Ficha) => {
    if (f.tipo !== 'hospedagem') return Number.MAX_SAFE_INTEGER;
    const i = texto.indexOf(f.nome.toLocaleLowerCase('pt-BR'));
    return i < 0 ? Number.MAX_SAFE_INTEGER - 1 : i;
  };
  return fichas
    .map((f, i) => ({ f, i, p: posicao(f) }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.f);
}

/** Datas e grupo do pedido atual da tarefa (vêm na resposta do agente). */
export interface Cenario {
  checkin?: string;
  checkout?: string;
  pessoas?: number;
}

/**
 * Ficha de um cenário anterior: o usuário mudou datas ou nº de pessoas depois dela. O botão
 * Reservar fica desativado (o backend também recusa com `cenario_desatualizado`).
 */
export function fichaDesatualizada(
  reservavel: FichaHospedagem['reservavel'],
  cenario: Cenario | undefined,
): boolean {
  if (!reservavel || !cenario) return false;
  return (
    (cenario.checkin !== undefined && reservavel.checkin !== cenario.checkin) ||
    (cenario.checkout !== undefined && reservavel.checkout !== cenario.checkout) ||
    (cenario.pessoas !== undefined && reservavel.hospedes !== cenario.pessoas)
  );
}
