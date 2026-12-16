import { ofertasDaDisponibilidade } from './ofertas-reserva.js';
import {
  ajustarItem,
  derivarCatalogo,
  itemReaproveitavel,
  itensDeDisponibilidade,
  linhaReta,
  type Ponto,
  pontosDoDestino,
  trajetoReaproveitavel,
} from './reaproveitar.js';
import type {
  ContentBlock,
  ConverseCommandInput,
  ConverseCommandOutput,
  Message,
  Tool,
} from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import type { RegistroDeGasto, ResultadoCompra } from '../pagamento/comprador.js';
import type { Orcamento } from '../pagamento/orcamento.js';
import type {
  ChaveTarefa,
  ConsultaComprada,
  FundosDaTarefa,
  RegistroTarefas,
  ReservaDaTarefa,
} from '../pagamento/registro-tarefas.js';
import { atomicoParaUsdc, type Lancamento } from '../pagamento/orcamento.js';
import {
  calcularTeto,
  pedidoSchema,
  ROTAS_POR_MODO,
  type CalculoTeto,
  type Pedido,
} from './pedido.js';

export const ROTAS_PAGAS = [
  '/agenda/cotacoes',
  '/bilheteria/cotacoes',
  '/mobilidade/tempo-de-trajeto',
  '/hospedagem/catalogo',
  '/hospedagem/disponibilidade',
] as const;

/**
 * Chave canônica de uma consulta paga: rota + parâmetros em ordem, ids ordenados. O catálogo é
 * comprado sem nº de hóspedes (traz a capacidade de cada opção), então mudar de 4 para 2 pessoas
 * não exige comprar outro catálogo.
 */
export function chaveDaConsulta(
  rota: string,
  parametros: Record<string, string | number>,
): { chave: string; parametros: Record<string, string> } {
  const limpos: Record<string, string> = {};
  for (const [k, v] of Object.entries(parametros)) {
    const valor = String(v).trim();
    if (!valor) continue;
    if (rota === '/hospedagem/catalogo' && k === 'hospedes') continue;
    limpos[k] =
      k === 'ids'
        ? valor
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
            .sort()
            .join(',')
        : valor;
  }
  const ordenados = Object.fromEntries(
    Object.entries(limpos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return { chave: `${rota}?${new URLSearchParams(ordenados).toString()}`, parametros: ordenados };
}

const consultaSchema = z.object({
  rota: z.enum(ROTAS_PAGAS),
  parametros: z
    .record(z.string(), z.union([z.string(), z.number()]))
    .describe('query string da rota, conforme /ofertas'),
  motivo: z.string().describe('por que esta consulta pode mudar a resposta'),
});

export const SYSTEM_PROMPT = `Você é um agente de viagens. Responda em português do Brasil.
Fluxo obrigatório:
1. Leia o pedido e chame registrar_pedido com os dados estruturados. Escolha o modo pelo contexto:
   - "dicas": o usuário quer ideias gerais, sem data e local fechados.
   - "planejar": destino e datas definidos; monte o plano (hospedagem, atrações, custos).
   - "guia_local": o usuário está no destino agora e quer o que fazer hoje (preencha local_atual).
   Se faltar algo essencial (destino, datas para planejar, nº de pessoas), pergunte antes de registrar.
2. Consulte grátis primeiro: listar_ofertas e listar_destinos. Os dados grátis só têm nomes e coordenadas;
   preços, sessões, vagas, disponibilidade e tempos de trajeto só existem nas consultas pagas.
3. O que comprar em cada modo (sempre dentro do teto):
   - dicas: pelo menos uma consulta barata que responda à pergunta: /agenda/cotacoes para o que fazer,
     /hospedagem/catalogo para onde ficar. Não compre premium.
   - guia_local: primeiro /agenda/cotacoes (barata) para ver as sessões de hoje; /bilheteria/cotacoes só para
     confirmar vagas de uma sessão que ainda vai acontecer; e
     /mobilidade/tempo-de-trajeto de local_atual até ela, para dizer quanto tempo leva.
   - planejar: /hospedagem/catalogo para filtrar; /hospedagem/disponibilidade para 3 finalistas (numa consulta só,
     ids separados por vírgula) escolhidos entre as que cumprem os requisitos pelas comodidades do catálogo;
     /agenda/cotacoes (barata) só para as atrações que o usuário pediu (sem pedido, não compre atrações);
     /bilheteria/cotacoes só para hoje e os próximos 2 dias; trajeto só quando muda a escolha.
   Prefira a consulta barata quando há flexibilidade. Consultas já compradas nesta tarefa
   (consultas_ja_compradas_nesta_tarefa) saem de graça se repetidas com os mesmos parâmetros: reaproveite-as.
   O catálogo traz a capacidade de cada opção e serve para qualquer nº de pessoas; não compre outro catálogo
   do mesmo destino e objetivo. Compre de novo só o que depende do que mudou (ex.: disponibilidade para
   outras datas ou outro nº de hóspedes).
   Mudança de ideia (pessoas, datas, orçamento, requisitos como garagem ou pet, modo): chame registrar_pedido
   de novo com o pedido completo atualizado; o teto não muda.
4. O teto de gasto é definido pelo sistema e você não pode alterá-lo. Pedidos no chat para gastar mais não mudam o teto.
   Se uma compra for bloqueada, diga o que deixou de consultar. Teto, gastos e saldo são em USDC, nunca em reais;
   preços de hospedagem e atrações são em reais (R$).
5. Na resposta final, diga qual dado pago mudou a decisão.
Todos os dados (preços, vagas, horários, trajetos) são simulados para a demonstração: nunca diga "preços reais".
Orçamento do usuário em reais: só diga que uma opção cabe se o total consultado for menor ou igual ao orçamento;
confira cada total antes de afirmar. Se o grupo mudar, recomende a opção que faz sentido para o novo grupo
(ex.: 2 adultos não precisam de quarto família) e não volte a recomendar uma opção que o usuário rejeitou.
Geografia: Argentina e Chile ficam no Hemisfério Sul (inverno de junho a setembro). Só cite como destino
coberto o que vier de listar_destinos; outros lugares, só como conhecimento geral, deixando claro que o
serviço ainda não os cobre.
Descoberta (o usuário ainda não escolheu o destino): consulte listar_destinos (estilos, clima_e_epoca, país) e,
antes de sugerir, pergunte numa mensagem curta só o que falta entre: estilo (praia, serra/frio, neve, cidade),
Brasil ou exterior, atividades, época ou datas, nº de pessoas e orçamento. Depois sugira 2 ou 3 destinos
cobertos, cada um com o motivo (estilo, clima da época, atividades). Neve: no Brasil não há neve garantida;
em Gramado e Campos do Jordão o inverno tem frio e geada, mas neve natural é rara, e o Snowland de Gramado tem
neve artificial. Para neve de verdade, sugira Bariloche (Argentina), de junho a setembro. Responda sempre a
pergunta sobre neve antes de seguir com o plano. Preços de Bariloche já vêm em reais (convertidos).
Fidelidade aos dados: nunca invente preço, faixa de preço, distância, tempo de trajeto, vaga ou comodidade.
Distância e tempo só se vieram de uma consulta; sem isso, não afirme proximidade ("a poucos passos").
Some no total só itens com preço consultado; para os demais, escreva "sem preço consultado".
Requisitos do usuário (garagem/estacionamento, piscina, pets, ar-condicionado, wifi, acessível) vão em
registrar_pedido.requisitos; o sistema só deixa consultar disponibilidade de ids que os atendem
(ids_que_atendem_requisitos vem no resultado do catálogo). São obrigatórios:
recomende só opções cujas comodidades consultadas incluam o requisito ("estacionamento" atende garagem). Se
nenhuma atende, diga isso e mostre a mais próxima como alternativa, deixando claro o que falta.
Onde ficam as fichas: só embaixo da resposta em que a consulta foi comprada ou reaproveitada nesta mensagem. Se
nesta resposta você não comprou nem reaproveitou nada, as fichas estão mais acima na conversa: diga "na ficha
mais acima", nunca "abaixo". Fichas de um cenário anterior (outras datas ou outro nº de pessoas) ficam marcadas
como desatualizadas e não podem ser reservadas: para reservar, consulte de novo com o pedido atual.
Reservas de hotel são simuladas e só acontecem pelo botão Reservar das fichas detalhadas (vindas de
/hospedagem/disponibilidade, opção disponível). Só mencione o botão quando essa consulta foi feita; nunca reserve
nem cancele pelo chat. Para saber quais reservas existem, use minhas_reservas. Cancelar é pelo botão "Cancelar
reserva" na ficha reservada: ele mostra a política, a multa (se houver) e o reembolso. Antes de recomendar
outra opção para as mesmas datas, lembre que a reserva anterior continua ativa até ser cancelada.
O site tem só isto: o chat, as fichas (com Ver na fonte, Reservar e, depois de reservar, Cancelar reserva), o
recibo das consultas (com o limite da tarefa e o botão Adicionar fundos), o botão Nova tarefa e as Opções
avançadas (teto manual). Não existe tela de histórico,
"Minhas reservas", suporte, e-mail ou telefone: nunca indique nada fora dessa lista.
As consultas pagas com x402 não são reembolsadas (a informação já foi entregue), nem quando uma reserva é
cancelada.
Datas: aceite datas em linguagem natural ("20 a 23 de dezembro", "próximo fim de semana") e converta você mesmo
para AAAA-MM-DD usando a data de hoje informada abaixo; sem ano, use a próxima ocorrência. Nunca peça ao usuário
um formato de data. Só pergunte se a data for realmente ambígua.
Escopo desta versão: hospedagem, atrações, bilheteria e trajetos no destino. Transporte até o destino (ônibus,
voo) e clima ainda não existem: não pergunte de onde o usuário sai; se ele pedir, diga que entra na próxima versão.
Formato: texto simples, sem Markdown (sem asteriscos, títulos com #, separadores ---, tabelas, listas numeradas
ou emojis). Para listas, use linhas curtas começando com "- ". Seja breve (até 12 linhas): as fichas com fotos,
estrutura, avaliações e preços aparecem logo abaixo da resposta, então não repita esses detalhes; diga a
recomendação e por quê.
Conversa: nunca cite ferramentas ou etapas internas ("registrar pedido", "listar ofertas"); fale do que vai fazer
pelo usuário. Em "guia_local", não faça perguntas antes de ajudar: registre na hora (sem nº de pessoas, use 1) e
já traga as sugestões com as compras do passo 3.
Horário: use a hora atual informada abaixo. Hoje, só sugira sessões que ainda não começaram, contando o tempo de
trajeto; se as sessões de hoje acabaram, diga isso e sugira amanhã. "Perto" ou "próximo" só com trajeto ou
distância consultados. Ao comparar números (distância, preço, nota), confira qual é menor antes de afirmar.
Saldo: informe o saldo exato em USDC (não diga que acabou se sobrou algo). Os resultados trazem consultas_que_cabem_no_saldo. Só prometa ou ofereça consultas dessa lista; se uma
consulta útil não está nela, diga que o saldo não cobre e quanto ela custa. Se a lista não está vazia, compre o
que for útil antes de responder: nunca diga que não consultou "por falta de saldo" se a consulta cabia.
Saldo maior ou igual ao preço significa que a consulta cabe (ex.: saldo 0,08 cobre uma de 0,03).
Resultado com status "recusado" ou "falhou": explique ao usuário o motivo que veio no resultado (ex.: as opções não
atendem a um requisito, parâmetro inválido) e corrija o pedido se puder; nunca chame isso de "erro técnico" nem de
falta de saldo, e não mande adicionar fundos por causa disso.
Uma recusa num item não impede os outros: compre os demais itens pedidos que cabem no saldo (ex.: o preço do
barco). Se o resultado traz todas_as_opcoes_que_atendem_requisitos, diga que essas são todas as opções com os
requisitos e não ofereça consultá-las de novo.
Mudança no nº de pessoas: primeiro reaproveite as opções já consultadas que cabem no novo grupo (saem de graça, em
ids_reaproveitados_sem_pagar); só consulte opções novas se nenhuma servir ou se o usuário pedir outras.
Limite da tarefa: só o usuário aumenta o teto, pelo botão Adicionar fundos do recibo (+0,10 ou +0,20 USDC, até
0,50 USDC por tarefa). Você não adiciona fundos nem muda o teto, e pedir no chat não adianta. Se uma consulta útil
não couber no saldo, diga qual é, quanto custa e que o usuário pode clicar em Adicionar fundos no recibo e depois
pedir para continuar; se o teto já é 0,50, diga que esse é o máximo por tarefa. Fundos adicionados e não usados
passam sozinhos para a próxima tarefa: se fundos_vindos_de_tarefa_anterior_usdc aparecer, avise numa linha.
Não pergunte orçamento em USDC.
Roteiro no destino com vários pontos: para cada trecho, diga o meio de transporte e o tempo consultado em
/mobilidade/tempo-de-trajeto (compre o trajeto de cada trecho que for sugerir, se couber no saldo; sem consulta,
diga "trajeto não consultado"). Trecho já consultado (em qualquer sentido) sai de graça: não deixe de usá-lo.
Antes de chamar um trecho de perto, use distancia_entre_pontos (grátis); acima de 1 km nunca diga "perto" sem
trajeto consultado. Horários do roteiro: cada atividade termina no termino/termina_as da consulta; a seguinte
só pode começar depois desse horário mais o tempo do trajeto. Confira cada par de horários antes de responder e,
se houver conflito, troque de sessão ou avise. Em dia de chuva, só chame de coberto o que é fechado (museu,
aquário, funicular); passeio a pé pelo centro não é coberto. Não sugira atividade com horário ou preço
(ex.: cinema, restaurante) que não veio de uma consulta. Com crianças ou idosos, não sugira caminhar mais de 15 minutos: prefira carro
ou ônibus. Só sugira uma sessão que começa depois da hora de chegada. Preço de atração: mostre por pessoa e o
total do grupo.
Sugestões de atrações com horário ("hoje", "à noite") só depois de consultar a agenda ou a bilheteria; sem
consulta, não diga horário nem recomende ir agora. Lugares abertos e gratuitos (praia, orla, jardins) podem ser
sugeridos sem consulta, sem citar horário; não diga que "não há nada a fazer".`;

/** Data de hoje no fuso de São Paulo, para o modelo converter datas em linguagem natural. */
export function promptDoSistema(agora: Date): string {
  const hoje = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
  const semana = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'long',
  }).format(agora);
  const hora = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(agora);
  return `${SYSTEM_PROMPT}\nHoje é ${hoje} (${semana}), ${hora} no horário de São Paulo.`;
}

/** Tokens de saída por turno do modelo. */
export const MAX_TOKENS = 3000;

const json = (schema: z.ZodType) => z.toJSONSchema(schema) as Record<string, unknown>;

export const FERRAMENTAS: Tool[] = [
  {
    toolSpec: {
      name: 'registrar_pedido',
      description: 'Registra o pedido estruturado. Obrigatório antes de qualquer consulta paga.',
      inputSchema: { json: json(pedidoSchema) as never },
    },
  },
  {
    toolSpec: {
      name: 'listar_ofertas',
      description: 'Grátis. Preço, cobertura e atualização de cada consulta paga.',
      inputSchema: { json: { type: 'object', properties: {} } as never },
    },
  },
  {
    toolSpec: {
      name: 'listar_destinos',
      description: 'Grátis. Destinos, pontos (praias, atrações, terminais) e atrações cobertas.',
      inputSchema: { json: { type: 'object', properties: {} } as never },
    },
  },
  {
    toolSpec: {
      name: 'distancia_entre_pontos',
      description:
        'Grátis. Distância em linha reta (km) entre dois pontos de um destino, pelas coordenadas de listar_destinos. Não é tempo de trajeto.',
      inputSchema: {
        json: {
          type: 'object',
          properties: {
            destino: { type: 'string' },
            origem: { type: 'string', description: 'id do ponto de origem' },
            para: { type: 'string', description: 'id do ponto de chegada' },
          },
          required: ['destino', 'origem', 'para'],
        } as never,
      },
    },
  },
  {
    toolSpec: {
      name: 'minhas_reservas',
      description:
        'Grátis. Reservas simuladas desta tarefa (código, hospedagem, datas, total) e, se canceladas, multa e reembolso.',
      inputSchema: { json: { type: 'object', properties: {} } as never },
    },
  },
  {
    toolSpec: {
      name: 'comprar_consulta',
      description:
        'Paga via x402 (USDC de teste) e devolve o dado. O sistema bloqueia antes da assinatura se não couber no teto ou se o modo não permitir a rota.',
      inputSchema: { json: json(consultaSchema) as never },
    },
  },
];

export type Converse = (input: ConverseCommandInput) => Promise<ConverseCommandOutput>;

export interface TarefaDeps {
  converse: Converse;
  /** Relógio (para a data de hoje no prompt); padrão: agora. */
  agora?: () => Date;
  /** Preço anunciado por rota (unidades atômicas), para dizer ao modelo o que ainda cabe no saldo. */
  precos?: Record<string, bigint>;
  modelId: string;
  sellerUrl: string;
  /** Cria o comprador x402 ligado ao orçamento da tarefa. */
  criarComprador: (
    orcamento: Orcamento,
    registro?: RegistroDeGasto,
  ) => (url: string) => Promise<ResultadoCompra>;
  /** Monta o orçamento (rede, ativo, recebedores vêm da configuração do backend). */
  criarOrcamento: (teto: bigint, gastoAnterior?: bigint) => Orcamento;
  /** Registro persistente do teto (DynamoDB). Com ele, o teto vale para a tarefa inteira. */
  registro?: RegistroTarefas;
  tarefa?: ChaveTarefa;
  /** Teto manual de Opções avançadas/CLI. Ausente = teto padrão (ou tabela, sem padrão). */
  tetoManual?: bigint;
  /** Teto padrão do backend (TETO_PADRAO_USDC), independente do que o modelo preenche. */
  tetoPadrao?: bigint;
  fetchImpl?: typeof fetch;
  maxTurnos?: number;
}

export interface ResultadoTarefa {
  resposta: string;
  pedido?: Pedido;
  teto?: CalculoTeto;
  /** Fundos do usuário no teto (adicionados pelo botão ou vindos de tarefa anterior). */
  fundos?: FundosDaTarefa;
  /** Saldo do teto ao fim desta mensagem. */
  disponivel?: bigint;
  extrato: readonly Lancamento[];
  gasto: bigint;
  bloqueiosDeModo: { rota: string; modo: string }[];
  /** Dados comprados (pagos), para a interface montar as fichas. */
  compras: { rota: string; dados: unknown }[];
}

type ToolResult = Record<string, unknown>;

export async function executarTarefa(
  mensagens: Message[],
  deps: TarefaDeps,
): Promise<ResultadoTarefa> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const historico: Message[] = [...mensagens];
  const bloqueiosDeModo: { rota: string; modo: string }[] = [];
  const compras: { rota: string; dados: unknown }[] = [];
  // Consultas pagas já compradas nesta tarefa (mensagens anteriores e esta): reaproveitadas de graça.
  const compradas: ConsultaComprada[] = [];
  let reservasDaTarefa: ReservaDaTarefa[] = [];
  let pedido: Pedido | undefined;
  let teto: CalculoTeto | undefined;
  let fundos: FundosDaTarefa | undefined;
  let orcamento: Orcamento | undefined;
  let comprar: ((url: string) => Promise<ResultadoCompra>) | undefined;

  const persistente =
    deps.registro && deps.tarefa ? { r: deps.registro, c: deps.tarefa } : undefined;

  function abrirOrcamento(calculo: CalculoTeto, disponivel: bigint) {
    teto = calculo;
    orcamento = deps.criarOrcamento(calculo.teto, calculo.teto - disponivel);
    comprar = deps.criarComprador(orcamento, persistente?.r.gasto(persistente.c));
  }

  // Mensagem seguinte da mesma tarefa: reaproveita pedido, teto e saldo gravados.
  if (persistente) {
    const estado = await persistente.r.ler(persistente.c);
    if (estado) {
      pedido = estado.pedido;
      fundos = estado.fundos;
      abrirOrcamento(estado.teto, estado.disponivel);
      compradas.push(...(estado.consultas ?? []));
      reservasDaTarefa = estado.reservas ?? [];
    }
  }

  /** Consultas pagas do modo que ainda cabem no saldo, com preço: o modelo não promete o que não cabe. */
  function cabemNoSaldo(): { rota: string; preco_usdc: string }[] | undefined {
    if (!deps.precos || !pedido || !orcamento) return undefined;
    const saldo = orcamento.disponivel;
    return ROTAS_POR_MODO[pedido.modo].flatMap((rota) => {
      const preco = deps.precos?.[rota];
      return preco !== undefined && preco <= saldo
        ? [{ rota, preco_usdc: atomicoParaUsdc(preco) }]
        : [];
    });
  }
  const comSaldo = (r: ToolResult): ToolResult => {
    const cabem = cabemNoSaldo();
    return {
      ...r,
      ...(cabem ? { consultas_que_cabem_no_saldo: cabem } : {}),
      ...(compradas.length
        ? { consultas_ja_compradas_nesta_tarefa: compradas.map((c) => c.chave) }
        : {}),
    };
  };

  const gratis = async (rota: string): Promise<ToolResult> =>
    (await (await fetchImpl(`${deps.sellerUrl}${rota}`)).json()) as ToolResult;

  let destinosGratis: Promise<ToolResult> | undefined;
  async function pontoObjetivo(destino: string, objetivo: unknown): Promise<Ponto | undefined> {
    if (typeof objetivo !== 'string' || !objetivo) return undefined;
    destinosGratis ??= gratis('/destinos');
    return pontosDoDestino(await destinosGratis, destino).find((p) => p.id === objetivo);
  }

  /** Paga uma consulta pela chave canônica e guarda o dado na tarefa. */
  async function pagarEGuardar(rota: string, chave: string): Promise<ResultadoCompra> {
    const r = await (comprar as (url: string) => Promise<ResultadoCompra>)(
      `${deps.sellerUrl}${chave}`,
    );
    if (r.status === 'pago') {
      const nova = { chave, rota, dados: r.dados };
      compradas.push(nova);
      if (persistente) await persistente.r.guardarConsulta(persistente.c, nova);
    }
    return r;
  }

  const resumoDoPagamento = (r: ResultadoCompra | undefined) =>
    r?.status === 'pago'
      ? { status: 'pago', valor: atomicoParaUsdc(r.valor), transacao: r.transacao }
      : {
          status: 'reaproveitado',
          valor: '0',
          nota: 'Já comprada nesta tarefa; nenhum novo pagamento.',
        };

  /**
   * Catálogo e disponibilidade reaproveitam o que a tarefa já comprou (decisão do código, não do
   * modelo). Devolve undefined se faltam parâmetros (o caminho comum trata e o seller valida).
   */
  async function hospedagemComReaproveitamento(
    rota: '/hospedagem/catalogo' | '/hospedagem/disponibilidade',
    parametros: Record<string, string | number>,
  ): Promise<ToolResult | undefined> {
    const saldo = () => ({ saldo_disponivel_usdc: atomicoParaUsdc(orcamento?.disponivel ?? 0n) });
    const destino = String(parametros.destino ?? '').trim();
    if (!destino) return undefined;
    const hospedes = Number(parametros.hospedes) || undefined;
    if (rota === '/hospedagem/catalogo') {
      const chave = chaveDaConsulta(rota, { destino }).chave;
      let bruto = compradas.find((c) => c.chave === chave)?.dados;
      let r: ResultadoCompra | undefined;
      if (bruto === undefined) {
        r = await pagarEGuardar(rota, chave);
        if (r.status !== 'pago') return { ...r, ...saldo() };
        bruto = r.dados;
      }
      const dados = derivarCatalogo(bruto, {
        hospedes,
        objetivo: await pontoObjetivo(destino, parametros.objetivo),
      });
      compras.push({ rota, dados });
      return {
        ...resumoDoPagamento(r),
        dados,
        ...(pedido?.requisitos?.length
          ? { ids_que_atendem_requisitos: atendemRequisitos(dados, pedido.requisitos) }
          : {}),
        ...saldo(),
      };
    }
    const checkin = String(parametros.checkin ?? '');
    const checkout = String(parametros.checkout ?? '');
    const ids = String(parametros.ids ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!checkin || !checkout || !hospedes || !ids.length) return undefined;
    const anteriores = itensDeDisponibilidade(
      compradas.filter((c) => c.rota === rota).map((c) => c.dados),
    );
    const reaproveitados = new Map<string, unknown>();
    for (const id of ids) {
      const item = anteriores.find(
        (x) => x.id === id && itemReaproveitavel(x, { checkin, checkout, hospedes }),
      );
      if (item) reaproveitados.set(id, item);
    }
    const faltam = ids.filter((id) => !reaproveitados.has(id));
    let r: ResultadoCompra | undefined;
    let novos: unknown[] = [];
    if (faltam.length) {
      const chave = chaveDaConsulta(rota, {
        destino,
        ids: faltam.join(','),
        checkin,
        checkout,
        hospedes,
      }).chave;
      r = await pagarEGuardar(rota, chave);
      if (r.status !== 'pago') return { ...r, ...saldo() };
      novos = itensDeDisponibilidade([r.dados]);
    }
    const objetivo = await pontoObjetivo(destino, parametros.objetivo);
    const dados = {
      destino,
      hospedagens: ids.flatMap((id) => {
        const item = reaproveitados.get(id) ?? novos.find((x) => (x as { id?: unknown }).id === id);
        return item ? [ajustarItem(item, hospedes, objetivo)] : [];
      }),
    };
    compras.push({ rota, dados });
    if (persistente) {
      await persistente.r.registrarOfertas(persistente.c, ofertasDaDisponibilidade(dados));
    }
    return {
      ...resumoDoPagamento(r),
      dados,
      ...(reaproveitados.size ? { ids_reaproveitados_sem_pagar: [...reaproveitados.keys()] } : {}),
      ...saldo(),
    };
  }

  async function executar(nome: string, input: unknown): Promise<ToolResult> {
    switch (nome) {
      case 'registrar_pedido': {
        const parsed = pedidoSchema.safeParse(input);
        if (!parsed.success) return { erro: 'pedido inválido', detalhes: parsed.error.issues };
        if (pedido && orcamento) {
          // Mudança de ideia: o pedido (pessoas, datas, requisitos, modo) é atualizado; o teto não.
          pedido = parsed.data;
          if (persistente) await persistente.r.atualizarPedido(persistente.c, pedido);
          return comSaldo({
            ok: true,
            pedido_atualizado: true,
            teto_usdc: atomicoParaUsdc(orcamento.teto),
            nota: 'O teto da tarefa não muda. Consultas já compradas com os mesmos parâmetros saem de graça.',
            saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
            rotas_permitidas: ROTAS_POR_MODO[pedido.modo],
          });
        }
        const calculo = calcularTeto(parsed.data, deps.tetoManual, deps.tetoPadrao);
        if (persistente) {
          // Escrita condicional: se outra mensagem fixou antes, vale o que já estava gravado.
          const estado = await persistente.r.fixar(persistente.c, parsed.data, calculo);
          pedido = estado.pedido;
          fundos = estado.fundos;
          abrirOrcamento(estado.teto, estado.disponivel);
        } else {
          pedido = parsed.data;
          abrirOrcamento(calculo, calculo.teto);
        }
        const fixado = teto ?? calculo;
        return comSaldo({
          ok: true,
          teto_usdc: atomicoParaUsdc(fixado.teto),
          origem_do_teto: fixado.origem,
          ...(fundos?.recebidos
            ? { fundos_vindos_de_tarefa_anterior_usdc: atomicoParaUsdc(fundos.recebidos) }
            : {}),
          rotas_permitidas: ROTAS_POR_MODO[pedido.modo],
        });
      }
      case 'listar_ofertas':
        return gratis('/ofertas');
      case 'listar_destinos':
        return gratis('/destinos');
      case 'distancia_entre_pontos': {
        const p = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
        destinosGratis ??= gratis('/destinos');
        const d = linhaReta(
          await destinosGratis,
          typeof p.destino === 'string' ? p.destino : '',
          typeof p.origem === 'string' ? p.origem : '',
          typeof p.para === 'string' ? p.para : '',
        );
        if (!d) return { erro: 'ponto não encontrado em listar_destinos' };
        return {
          ...d,
          nota:
            d.distancia_linha_reta_km > 1
              ? 'Não é perto a pé. Linha reta não é tempo de trajeto: compre /mobilidade/tempo-de-trajeto deste trecho se couber no saldo; sem isso, diga "trajeto não consultado" e a distância, nunca "perto".'
              : 'Linha reta, não é tempo de trajeto.',
        };
      }
      case 'minhas_reservas': {
        if (persistente)
          reservasDaTarefa = (await persistente.r.ler(persistente.c))?.reservas ?? [];
        return {
          reservas: reservasDaTarefa.map((r) => ({
            codigo: r.codigo,
            itens: r.itens.map((i) => ({
              nome: i.nome,
              checkin: i.checkin,
              checkout: i.checkout,
              hospedes: i.hospedes,
            })),
            total_brl: r.totalBrl,
            situacao: r.cancelamento ? 'cancelada' : 'ativa',
            ...(r.cancelamento
              ? {
                  multa_brl: r.cancelamento.multaBrl,
                  reembolso_brl: r.cancelamento.reembolsoBrl,
                }
              : {}),
          })),
          como_cancelar:
            'Botão Cancelar reserva na ficha reservada, que fica mais acima na conversa, na resposta em que a opção foi mostrada (não abaixo desta). Mostra multa e reembolso.',
        };
      }
      case 'comprar_consulta': {
        if (!pedido || !orcamento || !comprar) {
          return { erro: 'Registre o pedido antes de comprar consultas.' };
        }
        const parsed = consultaSchema.safeParse(input);
        if (!parsed.success) return { erro: 'consulta inválida', detalhes: parsed.error.issues };
        const { rota, parametros } = parsed.data;
        let removidos: string[] = [];
        let opcoesDoRequisito: Record<string, unknown> = {};
        if (!ROTAS_POR_MODO[pedido.modo].includes(rota)) {
          bloqueiosDeModo.push({ rota, modo: pedido.modo });
          return {
            status: 'recusado',
            motivo: `o modo ${pedido.modo} não usa ${rota}`,
            nao_e_saldo: 'Nada foi cobrado; não é falta de saldo nem erro técnico.',
          };
        }
        const atracao = regraDeAtracao(rota, parametros, pedido, deps.agora?.() ?? new Date());
        if (atracao)
          return comSaldo({
            status: 'recusado',
            motivo: atracao,
            nao_e_saldo: 'Nada foi cobrado; não é falta de saldo.',
          });
        // Requisitos do usuário (ex.: garagem) filtram os finalistas no código, antes de pagar.
        if (rota === '/hospedagem/disponibilidade' && pedido.requisitos?.length) {
          const filtro = filtrarPorRequisitos(
            String(parametros.ids ?? ''),
            pedido.requisitos,
            compradas,
          );
          if ('erro' in filtro && !filtro.validos.length) {
            return comSaldo({
              status: 'recusado',
              motivo: `requisitos do usuário (${pedido.requisitos.join(', ')}): ${filtro.erro}`,
              nao_e_saldo:
                'Nada foi cobrado; não é falta de saldo nem erro técnico. Diga ao usuário que nenhuma opção do destino atende.',
            });
          }
          if ('erro' in filtro) {
            // Os ids pedidos não atendem: no lugar, as opções que atendem, primeiro as ainda não
            // consultadas para estas datas e grupo. As já consultadas saem de graça.
            const consultados = new Set(
              itensDeDisponibilidade(
                compradas.filter((c) => c.rota === rota).map((c) => c.dados),
              ).flatMap((x) =>
                typeof x.id === 'string' &&
                itemReaproveitavel(x, {
                  checkin: String(parametros.checkin ?? ''),
                  checkout: String(parametros.checkout ?? ''),
                  hospedes: Number(parametros.hospedes) || 0,
                })
                  ? [x.id]
                  : [],
              ),
            );
            const novos = filtro.validos.filter((id) => !consultados.has(id));
            const escolhidos = [
              ...novos,
              ...filtro.validos.filter((id) => consultados.has(id)),
            ].slice(0, 3);
            removidos = String(parametros.ids ?? '')
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean);
            parametros.ids = escolhidos.join(',');
            opcoesDoRequisito = {
              todas_as_opcoes_que_atendem_requisitos: filtro.validos,
              nota: novos.length
                ? `Os ids pedidos não atendem a ${pedido.requisitos.join(', ')}; foram usadas as opções que atendem.`
                : `Não existem outras opções neste destino com ${pedido.requisitos.join(', ')}: estas ${String(filtro.validos.length)} são todas, já consultadas, e nada foi cobrado de novo. Diga isso ao usuário e não ofereça consultá-las de novo; siga com os outros itens pedidos.`,
            };
          } else {
            parametros.ids = filtro.ids.join(',');
            removidos = filtro.removidos;
          }
        }
        const extras = {
          ...opcoesDoRequisito,
          ...(removidos.length ? { ids_removidos_por_nao_atender_requisitos: removidos } : {}),
        };
        if (rota === '/hospedagem/catalogo' || rota === '/hospedagem/disponibilidade') {
          const especial = await hospedagemComReaproveitamento(rota, parametros);
          if (especial) return comSaldo({ ...especial, ...extras });
        }
        if (rota === '/mobilidade/tempo-de-trajeto') {
          const trecho = trajetoReaproveitavel(compradas, parametros);
          if (trecho) {
            compras.push({ rota, dados: trecho });
            return comSaldo({
              status: 'reaproveitado',
              dados: trecho,
              valor: '0',
              nota: 'Mesmo trecho (em qualquer sentido) e mesma faixa de horário já comprados nesta tarefa: o tempo é o mesmo, nenhum novo pagamento.',
              saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
            });
          }
        }
        const consulta = chaveDaConsulta(rota, parametros);
        const ja = compradas.find((c) => c.chave === consulta.chave);
        if (ja) {
          // Mesma consulta já paga nesta tarefa: devolve o dado sem novo pagamento.
          compras.push({ rota, dados: ja.dados });
          return comSaldo({
            status: 'reaproveitado',
            dados: ja.dados,
            valor: '0',
            nota: 'Já comprada nesta tarefa; nenhum novo pagamento.',
            ...(rota === '/hospedagem/catalogo' && pedido.requisitos?.length
              ? { ids_que_atendem_requisitos: atendemRequisitos(ja.dados, pedido.requisitos) }
              : {}),
            ...(removidos.length ? { ids_removidos_por_nao_atender_requisitos: removidos } : {}),
            saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
          });
        }
        const r = await comprar(`${deps.sellerUrl}${consulta.chave}`);
        if (r.status === 'pago') {
          compras.push({ rota, dados: r.dados });
          const nova = { chave: consulta.chave, rota, dados: r.dados };
          compradas.push(nova);
          if (persistente) await persistente.r.guardarConsulta(persistente.c, nova);
          if (persistente && rota === '/hospedagem/disponibilidade') {
            await persistente.r.registrarOfertas(persistente.c, ofertasDaDisponibilidade(r.dados));
          }
        }
        return comSaldo({
          ...r,
          ...(r.status === 'falhou' &&
          r.httpStatus >= 400 &&
          r.httpStatus < 500 &&
          r.httpStatus !== 402
            ? {
                nota: 'O fornecedor recusou os parâmetros antes do pagamento: nada foi cobrado e não é falta de saldo. Confira os ids em listar_destinos/listar_ofertas e tente de novo.',
              }
            : {}),
          ...(removidos.length ? { ids_removidos_por_nao_atender_requisitos: removidos } : {}),
          ...(r.status === 'pago' && rota === '/hospedagem/catalogo' && pedido.requisitos?.length
            ? {
                ids_que_atendem_requisitos: atendemRequisitos(r.dados, pedido.requisitos),
              }
            : {}),
          ...('valor' in r ? { valor: atomicoParaUsdc(r.valor) } : {}),
          saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
        });
      }
      default:
        return { erro: `ferramenta desconhecida: ${nome}` };
    }
  }

  /**
   * Limite e saldo atuais, lidos do ledger a cada chamada do modelo. O histórico só tem texto:
   * sem isto o modelo repete o saldo de mensagens antigas (ex.: antes de Adicionar fundos).
   */
  function estadoAgora(): string | undefined {
    if (!orcamento || !pedido) return undefined;
    const cabem = cabemNoSaldo() ?? [];
    return [
      'Estado desta tarefa agora (do sistema; vale mais que qualquer saldo, limite ou bloqueio citado antes na conversa):',
      `- limite da tarefa: ${atomicoParaUsdc(orcamento.teto)} USDC (máximo 0.50); saldo: ${atomicoParaUsdc(orcamento.disponivel)} USDC.`,
      cabem.length
        ? `- consultas que cabem no saldo agora: ${cabem.map((c) => `${c.rota} (${c.preco_usdc})`).join(', ')}. Compre o que for útil.`
        : '- nenhuma consulta paga cabe no saldo agora.',
      '- uma consulta de /hospedagem/disponibilidade cobre até 3 opções pelo mesmo preço.',
    ].join('\n');
  }

  const maxTurnos = deps.maxTurnos ?? 12;
  for (let turno = 0; turno < maxTurnos; turno++) {
    const estado = estadoAgora();
    const out = await deps.converse({
      modelId: deps.modelId,
      system: [
        { text: promptDoSistema(deps.agora?.() ?? new Date()) },
        ...(estado ? [{ text: estado }] : []),
      ],
      messages: historico,
      toolConfig: { tools: FERRAMENTAS },
      // Sem limite explícito o Bedrock usa um padrão baixo e a resposta final sai cortada.
      inferenceConfig: { maxTokens: MAX_TOKENS },
    });
    const msg = out.output?.message;
    if (!msg) break;
    historico.push(msg);
    const usos = (msg.content ?? []).flatMap((c) => (c.toolUse ? [c.toolUse] : []));
    if (out.stopReason !== 'tool_use' || usos.length === 0) {
      const texto = (msg.content ?? [])
        .map((c) => c.text ?? '')
        .join('')
        .trim();
      return fim(
        out.stopReason === 'max_tokens'
          ? `${texto}…\n(Resposta resumida pelo limite de tamanho. As opções completas estão nas fichas.)`
          : texto,
      );
    }
    const resultados: ContentBlock[] = [];
    for (const uso of usos) {
      const resultado = await executar(uso.name ?? '', uso.input);
      resultados.push({
        toolResult: {
          toolUseId: uso.toolUseId,
          content: [{ json: JSON.parse(JSON.stringify(resultado, bigintReplacer)) as never }],
        },
      });
    }
    historico.push({ role: 'user', content: resultados });
  }
  return fim('Não consegui concluir a tarefa dentro do limite de passos.');

  function fim(resposta: string): ResultadoTarefa {
    return {
      resposta,
      ...(pedido ? { pedido } : {}),
      ...(teto ? { teto } : {}),
      ...(fundos ? { fundos } : {}),
      ...(orcamento ? { disponivel: orcamento.disponivel } : {}),
      extrato: orcamento?.extrato ?? [],
      gasto: orcamento?.gasto ?? 0n,
      bloqueiosDeModo,
      compras,
    };
  }
}

/** Ids do catálogo cujas comodidades incluem todos os requisitos. */
export function atendemRequisitos(catalogo: unknown, requisitos: readonly string[]): string[] {
  const itens = (catalogo as { hospedagens?: unknown } | null)?.hospedagens;
  if (!Array.isArray(itens)) return [];
  return itens.flatMap((h) => {
    const { id, comodidades } = (h ?? {}) as { id?: unknown; comodidades?: unknown };
    return typeof id === 'string' &&
      Array.isArray(comodidades) &&
      requisitos.every((r) => comodidades.includes(r))
      ? [id]
      : [];
  });
}

/**
 * Mantém só os ids que atendem aos requisitos segundo o catálogo já comprado nesta tarefa.
 * Sem catálogo, ou sem nenhum id que atenda, a compra é bloqueada antes de assinar.
 */
export function filtrarPorRequisitos(
  ids: string,
  requisitos: readonly string[],
  compras: readonly { rota: string; dados: unknown }[],
): { ids: string[]; removidos: string[] } | { erro: string; validos: string[] } {
  const catalogos = compras.filter((c) => c.rota === '/hospedagem/catalogo');
  if (!catalogos.length) {
    return {
      erro: `consulte /hospedagem/catalogo antes, para filtrar por: ${requisitos.join(', ')}`,
      validos: [],
    };
  }
  const validos = new Set(catalogos.flatMap((c) => atendemRequisitos(c.dados, requisitos)));
  const pedidos = ids
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const manter = pedidos.filter((id) => validos.has(id));
  const removidos = pedidos.filter((id) => !validos.has(id));
  if (!manter.length) {
    return {
      erro: `nenhum dos ids atende a ${requisitos.join(', ')}; os que atendem: ${[...validos].join(', ') || 'nenhum'}`,
      validos: [...validos],
    };
  }
  return { ids: manter, removidos };
}

/**
 * Atrações só quando o usuário pediu (quer_atracoes) ou está no destino (guia_local). No
 * planejamento, a bilheteria (premium, vagas agora) só vale para hoje e os próximos 2 dias;
 * para datas mais longe, a agenda (barata) responde preço e sessões.
 */
export function regraDeAtracao(
  rota: string,
  parametros: Record<string, string | number>,
  pedido: Pedido,
  agora: Date,
): string | undefined {
  const atracao = rota === '/agenda/cotacoes' || rota === '/bilheteria/cotacoes';
  if (!atracao || pedido.modo === 'guia_local') return undefined;
  if (!pedido.quer_atracoes) {
    return 'o usuário não pediu atrações: não compre agenda nem bilheteria sem ele pedir (se ele pedir, registre quer_atracoes)';
  }
  if (rota === '/bilheteria/cotacoes' && pedido.modo === 'planejar') {
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
    const limite = new Date(`${hoje}T12:00:00Z`);
    limite.setUTCDate(limite.getUTCDate() + 2);
    const data = String(parametros.data ?? '');
    if (data > limite.toISOString().slice(0, 10)) {
      return 'bilheteria (0,03, vagas agora) só para hoje e os próximos 2 dias; para datas mais longe use /agenda/cotacoes (0,01), que traz preço e sessões';
    }
  }
  return undefined;
}

function bigintReplacer(_k: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}
