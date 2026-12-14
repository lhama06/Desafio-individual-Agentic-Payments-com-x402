/**
 * Lambda de chat (Node.js 22 ARM64, response streaming), como no projeto de referência:
 * API Gateway + Cognito → esta Lambda → AgentCore Runtime → NDJSON de volta ao navegador.
 * Variáveis: AGENT_RUNTIME_ARN, FRONTEND_ORIGIN.
 */
import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from '@aws-sdk/client-bedrock-agentcore';
import {
  eventosDoRuntime,
  lerCorpo,
  montarInvocacao,
  origemDoEvento,
  origemPermitida,
  sessaoDoRuntime,
  usuarioDoEvento,
} from './chat/nucleo.js';

interface Saida {
  write: (s: string) => void;
  end: () => void;
  writableEnded?: boolean;
}
declare const awslambda: {
  streamifyResponse: (h: (event: never, stream: Saida) => Promise<void>) => unknown;
  HttpResponseStream: { from: (s: Saida, meta: unknown) => Saida };
};

const runtime = new BedrockAgentCoreClient({ maxAttempts: 1 });

export const handler = awslambda.streamifyResponse(async (event, original) => {
  let stream: Saida | undefined;
  const headers = {
    'Content-Type': 'application/x-ndjson',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': origemPermitida(
      process.env.FRONTEND_ORIGIN,
      origemDoEvento(event),
    ),
    Vary: 'Origin',
  };
  const abrir = (statusCode: number) =>
    (stream ??= awslambda.HttpResponseStream.from(original, { statusCode, headers }));
  const emitir = (statusCode: number, valor: unknown) => {
    abrir(statusCode).write(`${JSON.stringify(valor)}\n`);
  };
  try {
    const userId = usuarioDoEvento(event);
    if (!userId) {
      emitir(401, { type: 'error', message: 'Autenticação necessária.' });
      return;
    }
    const corpo = lerCorpo(event);
    if (!corpo) {
      emitir(400, { type: 'error', message: 'Mensagem ou teto inválido.' });
      return;
    }
    emitir(200, { type: 'status', message: 'Conectando ao agente…' });
    const r = await runtime.send(
      new InvokeAgentRuntimeCommand({
        agentRuntimeArn: process.env.AGENT_RUNTIME_ARN,
        runtimeSessionId: sessaoDoRuntime(userId),
        contentType: 'application/json',
        accept: 'application/x-ndjson',
        payload: Buffer.from(JSON.stringify(montarInvocacao(userId, corpo))),
      }),
      { abortSignal: AbortSignal.timeout(110_000) },
    );
    if (!r.response) throw new Error('Sem resposta do agente.');
    for await (const item of eventosDoRuntime(r.response as AsyncIterable<Uint8Array>)) {
      emitir(200, item);
    }
  } catch (error) {
    console.error('Falha no chat', { errorType: error instanceof Error ? error.name : 'Unknown' });
    emitir(200, {
      type: 'error',
      message: 'Não foi possível concluir. Confira o recibo antes de repetir o pedido.',
    });
  } finally {
    const s = abrir(200);
    if (!s.writableEnded) s.end();
  }
});
