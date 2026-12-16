/**
 * Seller na AWS Lambda atrás do API Gateway (sem Cognito: clientes x402 acessam livremente).
 * Empacotado em ZIP pelo esbuild, Node.js 22 ARM64, como as Lambdas do projeto de referência.
 */
import serverlessExpressImport from '@codegenie/serverless-express';
import type { Context, Handler } from 'aws-lambda';
import type { Express } from 'express';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { criarFacilitador } from './facilitador/index.js';

// Os tipos do pacote não resolvem em NodeNext (imports sem extensão); declaramos o contrato usado.
const serverlessExpress = serverlessExpressImport as unknown as (opts: { app: Express }) => Handler;

let proxy: Promise<Handler> | undefined;

async function montar(): Promise<Handler> {
  const config = loadConfig();
  const facilitador = await criarFacilitador(config);
  return serverlessExpress({
    app: createApp({
      payTo: config.PAY_TO_ADDRESS as `0x${string}`,
      network: config.X402_NETWORK as `${string}:${string}`,
      facilitator: facilitador.cliente,
      assetsUrl: config.ASSETS_URL,
    }),
  });
}

export const handler = async (event: unknown, context: Context) => {
  proxy ??= montar();
  return (await proxy)(event, context, () => undefined) as unknown;
};
