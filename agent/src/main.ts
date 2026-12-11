/**
 * Ponto de entrada do AgentCore Runtime (empacotado em ZIP pelo esbuild, como na referência).
 * Variáveis: MODEL_ID, KMS_KEY_ID, SELLER_URL, SELLER_PAY_TO.
 */
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { KMSClient } from '@aws-sdk/client-kms';
import { criarComprador } from './pagamento/comprador.js';
import { Orcamento } from './pagamento/orcamento.js';
import { criarServidor, type RuntimeDeps } from './runtime.js';
import { createKmsSigner } from './wallet/kms-signer.js';

const USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const REDE = 'eip155:84532';
/** Modelo validado na conta do programa (projeto de referência). */
const MODELO_PADRAO = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

function env(nome: string): string {
  const v = process.env[nome];
  if (!v) throw new Error(`Variável ausente: ${nome}`);
  return v;
}

let cache: Promise<RuntimeDeps> | undefined;

function deps(): Promise<RuntimeDeps> {
  cache ??= (async () => {
    const bedrock = new BedrockRuntimeClient({ maxAttempts: 2 });
    const signer = await createKmsSigner(new KMSClient({}), env('KMS_KEY_ID'));
    const payTo = env('SELLER_PAY_TO');
    return {
      converse: (input) =>
        bedrock.send(
          new ConverseCommand({ ...input, inferenceConfig: { maxTokens: 1200, temperature: 0.2 } }),
          {
            abortSignal: AbortSignal.timeout(60_000),
          },
        ),
      modelId: process.env.MODEL_ID ?? MODELO_PADRAO,
      sellerUrl: env('SELLER_URL'),
      criarOrcamento: (teto) =>
        new Orcamento({ teto, rede: REDE, ativo: USDC_BASE_SEPOLIA, recebedores: [payTo] }),
      criarComprador: (orcamento) => criarComprador({ signer, rede: REDE, orcamento }),
    };
  })();
  return cache;
}

criarServidor(deps).listen(8080, '0.0.0.0');
