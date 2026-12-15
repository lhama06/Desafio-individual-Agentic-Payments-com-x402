/**
 * Lambda do POST /reservas, /reservas/cancelar e /fundos (API com autorizador Cognito). O usuário vem do token (`sub`), nunca
 * do corpo. Variáveis: TAREFAS_TABLE, FRONTEND_ORIGIN.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { processarFundos } from './reservas/fundos.js';
import { origemPermitida, processarCancelamento, processarReserva } from './reservas/processar.js';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const claims = event.requestContext.authorizer?.claims as Record<string, string> | undefined;
  let r;
  try {
    const deps = { doc, tabela: process.env.TAREFAS_TABLE ?? '', agora: () => new Date() };
    r = event.path.endsWith('/cancelar')
      ? await processarCancelamento(deps, claims?.sub, event.body)
      : event.path.endsWith('/fundos')
        ? await processarFundos(deps, claims?.sub, event.body)
        : await processarReserva(deps, claims?.sub, event.body);
  } catch (e) {
    console.error('erro na reserva', e instanceof Error ? e.message : 'desconhecido');
    r = { status: 500, corpo: { erro: 'erro_interno' } };
  }
  return {
    statusCode: r.status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origemPermitida(
        process.env.FRONTEND_ORIGIN,
        event.headers.origin ?? event.headers.Origin,
      ),
      Vary: 'Origin',
    },
    body: JSON.stringify(r.corpo),
  };
};
