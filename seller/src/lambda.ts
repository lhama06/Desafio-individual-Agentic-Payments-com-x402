/**
 * Seller na AWS Lambda atrás do API Gateway (sem Cognito: clientes x402 acessam livremente).
 * Empacotado em ZIP pelo esbuild, Node.js 22 ARM64, como as Lambdas do projeto de referência.
 */
import serverlessExpressImport from '@codegenie/serverless-express';
import type { Handler } from 'aws-lambda';
import type { Express } from 'express';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

// Os tipos do pacote não resolvem em NodeNext (imports sem extensão); declaramos o contrato usado.
const serverlessExpress = serverlessExpressImport as unknown as (opts: { app: Express }) => Handler;

const config = loadConfig();

export const handler = serverlessExpress({
  app: createApp({
    payTo: config.PAY_TO_ADDRESS as `0x${string}`,
    network: config.X402_NETWORK as `${string}:${string}`,
    facilitator: new HTTPFacilitatorClient({ url: config.FACILITATOR_URL }),
    assetsUrl: config.ASSETS_URL,
  }),
});
