import type { FacilitatorClient, RoutesConfig } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { DESTINOS } from './data/destinos.js';
import {
  catalogoHospedagem,
  disponibilidadeHospedagem,
  registroFonte,
} from './data/hospedagens.js';
import { agendaCotacoes, bilheteriaCotacoes, tempoDeTrajeto } from './data/servicos.js';
import { OFERTAS } from './ofertas.js';
import { validarAntesDoPagamento, type schemas } from './validacao.js';

export interface SellerOptions {
  /** Carteira que recebe os pagamentos. */
  payTo: `0x${string}`;
  /** Rede CAIP-2. Base Sepolia = eip155:84532. */
  network: `${string}:${string}`;
  facilitator: FacilitatorClient;
  /** Relógio injetável, para testes determinísticos. */
  now?: () => Date;
  syncFacilitatorOnStart?: boolean;
  /** Base das imagens ilustrativas (CloudFront). Vazio = caminho relativo. */
  assetsUrl?: string;
}

export function buildRoutes(opts: Pick<SellerOptions, 'payTo' | 'network'>): RoutesConfig {
  return Object.fromEntries(
    OFERTAS.map((o) => [
      o.rota,
      {
        accepts: [
          {
            scheme: 'exact',
            price: `$${o.precoUsdc}`,
            network: opts.network,
            payTo: opts.payTo,
            // Janela da autorização EIP-3009 (validBefore = relógio do buyer + este valor).
            // 60 s deixava pouca folga para relógio adiantado/atrasado e para a liquidação.
            maxTimeoutSeconds: JANELA_PAGAMENTO_S,
          },
        ],
        description: o.descricao,
        mimeType: 'application/json',
      },
    ]),
  );
}

/**
 * Registra no log por que um pagamento enviado foi recusado. O x402 devolve o motivo só nos
 * cabeçalhos (PAYMENT-RESPONSE na liquidação, PAYMENT-REQUIRED na verificação) e corpo vazio.
 * Nunca registra a assinatura nem o payload.
 */
export function registrarFalhaDePagamento(req: Request, res: Response, next: NextFunction): void {
  if (req.get('PAYMENT-SIGNATURE')) {
    res.on('finish', () => {
      if (res.statusCode < 400) return;
      console.warn('pagamento recusado', {
        rota: req.path,
        status: res.statusCode,
        motivo: motivoDosCabecalhos(
          res.getHeader('PAYMENT-RESPONSE'),
          res.getHeader('PAYMENT-REQUIRED'),
        ),
      });
    });
  }
  next();
}

export function motivoDosCabecalhos(liquidacao: unknown, exigencia: unknown): string {
  for (const [valor, campos] of [
    [liquidacao, ['errorReason', 'errorMessage']],
    [exigencia, ['error']],
  ] as const) {
    if (typeof valor !== 'string') continue;
    try {
      const dados = JSON.parse(Buffer.from(valor, 'base64').toString('utf8')) as Record<
        string,
        unknown
      >;
      const partes = campos.map((c) => dados[c]).filter((v) => typeof v === 'string' && v);
      if (partes.length) return partes.join(': ');
    } catch {
      // cabeçalho ilegível: segue para o próximo
    }
  }
  return 'sem motivo informado';
}

/** Validade da autorização de pagamento, em segundos. */
export const JANELA_PAGAMENTO_S = 300;

export function createApp(opts: SellerOptions): Express {
  const now = opts.now ?? (() => new Date());
  const assetsUrl = opts.assetsUrl ?? '';
  const app = express();
  app.disable('x-powered-by');

  // ---------- Rotas gratuitas ----------
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/ofertas', (_req, res) => {
    res.json({
      rede: opts.network,
      ativo: 'USDC',
      recebedor: opts.payTo,
      dados: 'simulados (demo)',
      ofertas: OFERTAS.map((o) => ({
        rota: o.rota,
        modulo: o.modulo,
        papel: o.papel,
        preco_usdc: o.precoUsdc,
        descricao: o.descricao,
        cobertura: o.cobertura,
        atualizacao: o.atualizacao,
        parametros: o.parametros,
      })),
    });
  });

  app.get('/destinos', (_req, res) => {
    res.json({
      destinos: DESTINOS.map((d) => ({
        id: d.id,
        nome: d.nome,
        pais: d.pais,
        moeda: d.moeda,
        moeda_local: d.moedaLocal,
        estilos: d.estilos,
        clima_e_epoca: d.clima,
        pontos: d.pontos,
        atracoes: d.atracoes.map((a) => ({
          id: a.id,
          nome: a.nome,
          ponto: a.pontoId,
          duracao_min: a.duracaoMin,
        })),
      })),
    });
  });

  // Página "Ver na fonte" da demo: mostra o registro bruto com o aviso de fonte simulada.
  app.get('/fontes/:id', (req, res) => {
    const registro = registroFonte(req.params.id);
    if (!registro) {
      res.status(404).json({ erro: 'fonte_nao_encontrada' });
      return;
    }
    res.json(registro);
  });

  // ---------- Rotas pagas (x402) ----------
  app.use(registrarFalhaDePagamento);
  app.use(validarAntesDoPagamento);

  const resourceServer = new x402ResourceServer(opts.facilitator).register(
    opts.network,
    new ExactEvmScheme(),
  );
  app.use(
    paymentMiddleware(
      buildRoutes(opts),
      resourceServer,
      undefined,
      undefined,
      opts.syncFacilitatorOnStart ?? true,
    ),
  );

  app.get('/agenda/cotacoes', (_req, res) => {
    const p = res.locals.params as z.output<(typeof schemas)['/agenda/cotacoes']>;
    res.json(
      agendaCotacoes(
        { destino: p.destino, atracao: p.atracao, dataInicio: p.data_inicio, dias: p.dias },
        now(),
      ),
    );
  });

  app.get('/bilheteria/cotacoes', (_req, res) => {
    const p = res.locals.params as z.output<(typeof schemas)['/bilheteria/cotacoes']>;
    res.json(bilheteriaCotacoes(p, now()));
  });

  app.get('/mobilidade/tempo-de-trajeto', (_req, res) => {
    const p = res.locals.params as z.output<(typeof schemas)['/mobilidade/tempo-de-trajeto']>;
    res.json(tempoDeTrajeto(p));
  });

  app.get('/hospedagem/catalogo', (_req, res) => {
    const p = res.locals.params as z.output<(typeof schemas)['/hospedagem/catalogo']>;
    res.json(catalogoHospedagem(p, now(), assetsUrl));
  });

  app.get('/hospedagem/disponibilidade', (_req, res) => {
    const p = res.locals.params as z.output<(typeof schemas)['/hospedagem/disponibilidade']>;
    res.json(disponibilidadeHospedagem(p, now(), assetsUrl));
  });

  // Respostas próprias para rota inexistente e erro: nada de página HTML com stack trace
  // (e o finalhandler do Express quebra no adaptador da Lambda).
  app.use((_req, res) => {
    res.status(404).json({ erro: 'rota_nao_encontrada' });
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- o Express reconhece o tratador de erro pelos 4 parâmetros
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('erro interno', err instanceof Error ? err.message : 'desconhecido');
    res.status(500).json({ erro: 'erro_interno' });
  });

  return app;
}
