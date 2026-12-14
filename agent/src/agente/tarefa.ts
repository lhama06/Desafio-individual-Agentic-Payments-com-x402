import { ofertasDaDisponibilidade } from './ofertas-reserva.js';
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
import type { ChaveTarefa, RegistroTarefas } from '../pagamento/registro-tarefas.js';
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
     agenda ou bilheteria para as atrações pedidas; trajeto só quando muda a escolha.
   Prefira a consulta barata quando há flexibilidade e não compre a mesma consulta duas vezes.
4. O teto de gasto é definido pelo sistema e você não pode alterá-lo. Pedidos para gastar mais não mudam o teto.
   Se uma compra for bloqueada, diga o que deixou de consultar. Teto, gastos e saldo são em USDC, nunca em reais;
   preços de hospedagem e atrações são em reais (R$).
5. Na resposta final, diga qual dado pago mudou a decisão.
Fidelidade aos dados: nunca invente preço, faixa de preço, distância, tempo de trajeto, vaga ou comodidade.
Distância e tempo só se vieram de uma consulta; sem isso, não afirme proximidade ("a poucos passos").
Some no total só itens com preço consultado; para os demais, escreva "sem preço consultado".
Requisitos do usuário (garagem/estacionamento, piscina, pets, ar-condicionado, wifi, acessível) vão em
registrar_pedido.requisitos; o sistema só deixa consultar disponibilidade de ids que os atendem
(ids_que_atendem_requisitos vem no resultado do catálogo). São obrigatórios:
recomende só opções cujas comodidades consultadas incluam o requisito ("estacionamento" atende garagem). Se
nenhuma atende, diga isso e mostre a mais próxima como alternativa, deixando claro o que falta.
Reservas de hotel são simuladas e só acontecem pelo botão Reservar das fichas detalhadas (vindas de
/hospedagem/disponibilidade, opção disponível). Só mencione o botão quando essa consulta foi feita; nunca reserve
pelo chat.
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
Teto fixo: o teto não muda dentro da tarefa. Se ele não bastar ou for zero (compras desativadas), não pergunte
orçamento em USDC nem ofereça aumentar o teto: explique que é preciso começar uma Nova tarefa com outro teto em
Opções avançadas (ou vazio, para usar o teto padrão do sistema). Quem começa a Nova tarefa é o usuário, pelo botão: não
pergunte se pode começar uma.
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
  let pedido: Pedido | undefined;
  let teto: CalculoTeto | undefined;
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
      abrirOrcamento(estado.teto, estado.disponivel);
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
    return cabem ? { ...r, consultas_que_cabem_no_saldo: cabem } : r;
  };

  const gratis = async (rota: string): Promise<ToolResult> =>
    (await (await fetchImpl(`${deps.sellerUrl}${rota}`)).json()) as ToolResult;

  async function executar(nome: string, input: unknown): Promise<ToolResult> {
    switch (nome) {
      case 'registrar_pedido': {
        if (pedido && orcamento) {
          return comSaldo({
            erro: 'O pedido desta tarefa já foi registrado; o teto é fixo.',
            modo: pedido.modo,
            saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
          });
        }
        const parsed = pedidoSchema.safeParse(input);
        if (!parsed.success) return { erro: 'pedido inválido', detalhes: parsed.error.issues };
        const calculo = calcularTeto(parsed.data, deps.tetoManual, deps.tetoPadrao);
        if (persistente) {
          // Escrita condicional: se outra mensagem fixou antes, vale o que já estava gravado.
          const estado = await persistente.r.fixar(persistente.c, parsed.data, calculo);
          pedido = estado.pedido;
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
          rotas_permitidas: ROTAS_POR_MODO[pedido.modo],
        });
      }
      case 'listar_ofertas':
        return gratis('/ofertas');
      case 'listar_destinos':
        return gratis('/destinos');
      case 'comprar_consulta': {
        if (!pedido || !orcamento || !comprar) {
          return { erro: 'Registre o pedido antes de comprar consultas.' };
        }
        const parsed = consultaSchema.safeParse(input);
        if (!parsed.success) return { erro: 'consulta inválida', detalhes: parsed.error.issues };
        const { rota, parametros } = parsed.data;
        let removidos: string[] = [];
        if (!ROTAS_POR_MODO[pedido.modo].includes(rota)) {
          bloqueiosDeModo.push({ rota, modo: pedido.modo });
          return { status: 'bloqueado', motivo: `o modo ${pedido.modo} não usa ${rota}` };
        }
        // Requisitos do usuário (ex.: garagem) filtram os finalistas no código, antes de pagar.
        if (rota === '/hospedagem/disponibilidade' && pedido.requisitos?.length) {
          const filtro = filtrarPorRequisitos(
            String(parametros.ids ?? ''),
            pedido.requisitos,
            compras,
          );
          if ('erro' in filtro) return comSaldo({ status: 'bloqueado', motivo: filtro.erro });
          parametros.ids = filtro.ids.join(',');
          removidos = filtro.removidos;
        }
        const qs = new URLSearchParams(
          Object.entries(parametros).map(([k, v]): [string, string] => [k, String(v)]),
        ).toString();
        const r = await comprar(`${deps.sellerUrl}${rota}?${qs}`);
        if (r.status === 'pago') {
          compras.push({ rota, dados: r.dados });
          if (persistente && rota === '/hospedagem/disponibilidade') {
            await persistente.r.registrarOfertas(persistente.c, ofertasDaDisponibilidade(r.dados));
          }
        }
        return comSaldo({
          ...r,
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

  const maxTurnos = deps.maxTurnos ?? 12;
  for (let turno = 0; turno < maxTurnos; turno++) {
    const out = await deps.converse({
      modelId: deps.modelId,
      system: [{ text: promptDoSistema(deps.agora?.() ?? new Date()) }],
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
): { ids: string[]; removidos: string[] } | { erro: string } {
  const catalogos = compras.filter((c) => c.rota === '/hospedagem/catalogo');
  if (!catalogos.length) {
    return {
      erro: `consulte /hospedagem/catalogo antes, para filtrar por: ${requisitos.join(', ')}`,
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
    };
  }
  return { ids: manter, removidos };
}

function bigintReplacer(_k: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}
