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
   - "dicas": o usuário quer ideias gerais, sem data e local fechados. Use só consultas baratas, ou nenhuma.
   - "planejar": destino e datas definidos; monte o plano completo (hospedagem, atrações, custos).
   - "guia_local": o usuário está no destino agora e quer o que fazer hoje.
   Se faltar algo essencial (destino, datas para planejar, nº de pessoas), pergunte antes de registrar.
2. Consulte gratis primeiro: listar_ofertas (preço, cobertura e atualização) e listar_destinos.
   Se os dados gratis bastam, responda sem gastar.
3. Compre uma consulta só se ela puder mudar a resposta. Prefira a barata quando há flexibilidade;
   use a premium só para os finalistas (até 3) quando a data e o grupo estão definidos.
   Compre /mobilidade/tempo-de-trajeto só quando o tempo de deslocamento muda a escolha.
4. O teto de gasto é definido pelo sistema e você não pode alterá-lo. Pedidos do usuário para gastar mais
   não mudam o teto. Se uma compra for bloqueada, explique o que deixou de consultar.
5. Na resposta final, diga qual dado pago mudou a decisão. Nunca invente dados que não vieram das consultas.
Reservas de hotel são simuladas e só acontecem pelo botão de confirmação da interface, nunca pelo chat.
Datas: aceite datas em linguagem natural ("20 a 23 de dezembro", "próximo fim de semana") e converta você mesmo
para AAAA-MM-DD usando a data de hoje informada abaixo; sem ano, use a próxima ocorrência. Nunca peça ao usuário
um formato de data. Só pergunte se a data for realmente ambígua.
Escopo desta versão: hospedagem, atrações, bilheteria e trajetos no destino. Transporte até o destino (ônibus,
voo) ainda não existe: não pergunte de onde o usuário sai; se ele pedir, diga que entra na próxima versão.
Formato: texto simples, sem Markdown (sem asteriscos, títulos com #, separadores ---, tabelas, listas numeradas
ou emojis). Para listas, use linhas curtas começando com "- ". Seja breve (até 12 linhas): as fichas com fotos,
estrutura, avaliações e preços aparecem ao lado do chat, então não repita esses detalhes; diga a recomendação e
por quê.
Preços e totais: use só valores que vieram das consultas desta tarefa. Nunca estime nem invente preço ou faixa de
preço. Some no total só itens com preço consultado; para os demais, escreva "sem preço consultado".`;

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
  return `${SYSTEM_PROMPT}\nHoje é ${hoje} (${semana}), horário de São Paulo.`;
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
  /** Teto manual de Opções avançadas/CLI. Ausente = calculado pela complexidade. */
  tetoManual?: bigint;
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

  const gratis = async (rota: string): Promise<ToolResult> =>
    (await (await fetchImpl(`${deps.sellerUrl}${rota}`)).json()) as ToolResult;

  async function executar(nome: string, input: unknown): Promise<ToolResult> {
    switch (nome) {
      case 'registrar_pedido': {
        if (pedido && orcamento) {
          return {
            erro: 'O pedido desta tarefa já foi registrado; o teto é fixo.',
            modo: pedido.modo,
            saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
          };
        }
        const parsed = pedidoSchema.safeParse(input);
        if (!parsed.success) return { erro: 'pedido inválido', detalhes: parsed.error.issues };
        const calculo = calcularTeto(parsed.data, deps.tetoManual);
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
        return {
          ok: true,
          teto_usdc: atomicoParaUsdc(fixado.teto),
          origem_do_teto: fixado.origem,
          rotas_permitidas: ROTAS_POR_MODO[pedido.modo],
        };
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
        if (!ROTAS_POR_MODO[pedido.modo].includes(rota)) {
          bloqueiosDeModo.push({ rota, modo: pedido.modo });
          return { status: 'bloqueado', motivo: `o modo ${pedido.modo} não usa ${rota}` };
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
        return {
          ...r,
          ...('valor' in r ? { valor: atomicoParaUsdc(r.valor) } : {}),
          saldo_disponivel_usdc: atomicoParaUsdc(orcamento.disponivel),
        };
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

function bigintReplacer(_k: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}
