import { describe, expect, it } from 'vitest';
import {
  eventosDoRuntime,
  lerCorpo,
  montarInvocacao,
  sessaoDoRuntime,
  usuarioDoEvento,
} from '../src/chat/nucleo.js';

const comSub = (sub: unknown) => ({ requestContext: { authorizer: { claims: { sub } } } });
const corpo = (v: unknown) => ({ body: JSON.stringify(v) });
const enc = new TextEncoder();
async function* partes(...s: string[]) {
  await Promise.resolve();
  for (const p of s) yield enc.encode(p);
}
async function coletar(it: AsyncIterable<Record<string, unknown>>) {
  const r: Record<string, unknown>[] = [];
  for await (const i of it) r.push(i);
  return r;
}

describe('usuário do evento', () => {
  it('usa o sub validado pelo Cognito', () => {
    expect(usuarioDoEvento(comSub('abc-123'))).toBe('abc-123');
  });
  it('recusa ausente, vazio, com espaços ou de outro tipo', () => {
    expect(usuarioDoEvento({})).toBeNull();
    expect(usuarioDoEvento(comSub(''))).toBeNull();
    expect(usuarioDoEvento(comSub(' abc'))).toBeNull();
    expect(usuarioDoEvento(comSub(42))).toBeNull();
  });
});

describe('corpo do chat', () => {
  const msgs = [{ role: 'user', text: 'Quero dicas para Santos' }];

  it('aceita mensagens e teto manual dentro do limite', () => {
    expect(lerCorpo(corpo({ messages: msgs, tetoManualUsdc: '0.05' }))).toEqual({
      messages: msgs,
      tetoManualUsdc: '0.05',
    });
  });

  it('recusa teto acima de 0,50 USDC, zero ou em formato livre', () => {
    for (const t of ['0.51', '1', '0', '0.5000001', '50 centavos']) {
      expect(lerCorpo(corpo({ messages: msgs, tetoManualUsdc: t }))).toBeNull();
    }
    expect(lerCorpo(corpo({ messages: msgs, tetoManualUsdc: '0.5' }))).not.toBeNull();
  });

  it('exige que a última mensagem seja do usuário', () => {
    expect(lerCorpo(corpo({ messages: [...msgs, { role: 'assistant', text: 'ok' }] }))).toBeNull();
  });

  it('recusa corpo ausente, base64, JSON inválido ou grande demais', () => {
    expect(lerCorpo({})).toBeNull();
    expect(lerCorpo({ body: 'e30=', isBase64Encoded: true })).toBeNull();
    expect(lerCorpo({ body: '{' })).toBeNull();
    expect(lerCorpo({ body: 'x'.repeat(70_000) })).toBeNull();
    expect(lerCorpo(corpo({ messages: [] }))).toBeNull();
  });

  it('monta a invocação do runtime no formato do Bedrock', () => {
    const c = lerCorpo(corpo({ messages: msgs }));
    expect(c).not.toBeNull();
    if (!c) return;
    expect(montarInvocacao('u1', c)).toEqual({
      userId: 'u1',
      messages: [{ role: 'user', content: [{ text: 'Quero dicas para Santos' }] }],
    });
    expect(montarInvocacao('u1', { ...c, tetoManualUsdc: '0.1' })).toHaveProperty(
      'tetoManualUsdc',
      '0.1',
    );
  });
});

describe('sessão do runtime', () => {
  it('tem 64 caracteres e muda a cada tarefa', () => {
    expect(sessaoDoRuntime('u1', 'a')).toHaveLength(64);
    expect(sessaoDoRuntime('u1', 'a')).not.toBe(sessaoDoRuntime('u1', 'b'));
    expect(sessaoDoRuntime('u1')).not.toBe(sessaoDoRuntime('u1'));
  });
});

describe('eventos do runtime', () => {
  it('repassa status, resposta e recibo mesmo com linhas quebradas entre partes', async () => {
    const r = await coletar(
      eventosDoRuntime(
        partes(
          '{"type":"status","message":"a"}\n{"type":"resp',
          'osta","text":"oi"}\n\n',
          '{"type":"recibo","gastoUsdc":"0.01"}\n{"type":"outro"}\n',
        ),
      ),
    );
    expect(r.map((e) => e.type)).toEqual(['status', 'resposta', 'recibo']);
  });

  it('transforma erro do runtime em falha genérica', async () => {
    await expect(
      coletar(eventosDoRuntime(partes('{"type":"error","code":"X","message":"interno"}\n'))),
    ).rejects.toThrow('O agente não concluiu a tarefa.');
  });

  it('interrompe resposta maior que o limite', async () => {
    await expect(coletar(eventosDoRuntime(partes('x'.repeat(20)), 10))).rejects.toThrow('limite');
  });
});
