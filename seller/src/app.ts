import type { FacilitatorClient, RoutesConfig } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import express, { type Express } from 'express';
import type { z } from 'zod';
import { DESTINOS } from './data/destinos.js';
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
            maxTimeoutSeconds: 60,
          },
        ],
        description: o.descricao,
        mimeType: 'application/json',
      },
    ]),
  );
}

export function createApp(opts: SellerOptions): Express {
  const now = opts.now ?? (() => new Date());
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

  // ---------- Rotas pagas (x402) ----------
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

  return app;
}
