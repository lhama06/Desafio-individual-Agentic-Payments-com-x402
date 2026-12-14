import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { sintetizador } from '../lib/sintetizador.js';
import { ViagensStack } from '../lib/viagens-stack.js';

const raiz = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const app = new App();
const prefixo: unknown = app.node.tryGetContext('prefix') ?? 'paulo-antonio';
if (typeof prefixo !== 'string' || !/^[a-z][a-z0-9-]{2,24}$/.test(prefixo)) {
  throw new Error('Prefixo deve ter de 3 a 25 caracteres: letras minúsculas, números e hífen.');
}
const payTo: unknown = app.node.tryGetContext('payTo');
if (typeof payTo !== 'string')
  throw new Error('Informe --context payTo=0x... (carteira do seller).');
const kmsKeyId: unknown = app.node.tryGetContext('kmsKeyId');
const gasKmsKeyId: unknown = app.node.tryGetContext('gasKmsKeyId');

new ViagensStack(app, `${prefixo}-viagens`, {
  prefixo,
  payTo,
  carteiraKmsKeyId: typeof kmsKeyId === 'string' && kmsKeyId.length > 0 ? kmsKeyId : undefined,
  gasKmsKeyId: typeof gasKmsKeyId === 'string' && gasKmsKeyId.length > 0 ? gasKmsKeyId : undefined,
  somenteBackend: app.node.tryGetContext('backendOnly') === 'true',
  acessoCloudFront: app.node.tryGetContext('cloudfrontAccess') === 'oai' ? 'oai' : 'oac',
  codigo: {
    seller: resolve(raiz, 'seller/build/lambda'),
    runtime: resolve(raiz, 'agent/build/runtime'),
    chat: resolve(raiz, 'agent/build/chat'),
    reservas: resolve(raiz, 'seller/build/reservas'),
  },
  synthesizer: sintetizador(prefixo),
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  description: 'Desafio individual 2 - agente de viagens com pagamentos x402 (Base Sepolia)',
});
