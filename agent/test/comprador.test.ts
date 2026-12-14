import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { criarComprador, motivoDaFalha } from '../src/pagamento/comprador.js';
import { criarRegistroEmMemoria } from '../src/pagamento/registro-tarefas.js';
import { Orcamento, usdcParaAtomico } from '../src/pagamento/orcamento.js';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SELLER = '0x1111111111111111111111111111111111111111';
const REDE = 'eip155:84532';
// Chave efêmera gerada a cada execução: nenhuma chave privada fica no repositório.
const account = privateKeyToAccount(generatePrivateKey());

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');

/** Seller falso: 402 sem pagamento; 200 + PAYMENT-RESPONSE com pagamento. */
function fakeSeller(opts: {
  amount: string;
  payTo?: string;
  free?: boolean;
  fail?: number;
  cair?: boolean;
  v1?: boolean;
  liquidacao?: { status: number; resposta?: unknown };
}) {
  const calls: { paid: boolean }[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const paid = req.headers.has('PAYMENT-SIGNATURE');
    calls.push({ paid });
    if (opts.free) return Promise.resolve(Response.json({ ok: true }));
    if (!paid) {
      const required = {
        x402Version: 2,
        resource: { url: req.url, description: 'teste', mimeType: 'application/json' },
        accepts: [
          {
            scheme: 'exact',
            network: REDE,
            amount: opts.amount,
            asset: USDC,
            payTo: opts.payTo ?? SELLER,
            maxTimeoutSeconds: 60,
            extra: { name: 'USDC', version: '2' },
          },
        ],
      };
      return Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 402,
          headers: { 'PAYMENT-REQUIRED': b64(required), 'content-type': 'application/json' },
        }),
      );
    }
    if (opts.cair) return Promise.reject(new Error('conexão caiu'));
    if (opts.liquidacao) {
      const { status, resposta } = opts.liquidacao;
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (resposta) headers['PAYMENT-RESPONSE'] = b64(resposta);
      return Promise.resolve(new Response(JSON.stringify({ dado: 1 }), { status, headers }));
    }
    if (opts.fail) return Promise.resolve(new Response('erro', { status: opts.fail }));
    if (opts.v1) {
      return Promise.resolve(
        Response.json(
          { dado: 42 },
          { headers: { 'X-PAYMENT-RESPONSE': b64({ success: true, transaction: '0xtx' }) } },
        ),
      );
    }
    return Promise.resolve(
      Response.json(
        { dado: 42 },
        {
          headers: {
            'PAYMENT-RESPONSE': b64({ success: true, transaction: '0xtx', network: REDE }),
          },
        },
      ),
    );
  };
  return { impl: impl, calls };
}

const orcamento = (teto: string) =>
  new Orcamento({ teto: usdcParaAtomico(teto), rede: REDE, ativo: USDC, recebedores: [SELLER] });

describe('comprador x402', () => {
  it('paga, recebe o dado e confirma no extrato', async () => {
    const o = orcamento('0.05');
    const seller = fakeSeller({ amount: '30000' });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: seller.impl,
    });
    const r = await comprar('http://seller/bilheteria/cotacoes');
    expect(r).toMatchObject({
      status: 'pago',
      dados: { dado: 42 },
      valor: 30_000n,
      transacao: '0xtx',
    });
    expect(o.gasto).toBe(30_000n);
    expect(seller.calls).toEqual([{ paid: false }, { paid: true }]);
  });

  it('bloqueia antes de assinar quando o teto não cobre', async () => {
    const o = orcamento('0.01');
    const seller = fakeSeller({ amount: '20000' });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: seller.impl,
    });
    const r = await comprar('http://seller/mobilidade');
    expect(r.status).toBe('bloqueado');
    // Nenhuma requisição com assinatura saiu.
    expect(seller.calls.every((c) => !c.paid)).toBe(true);
    expect(o.gasto).toBe(0n);
  });

  it('bloqueia destinatário fora da lista', async () => {
    const seller = fakeSeller({
      amount: '10000',
      payTo: '0x9999999999999999999999999999999999999999',
    });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: orcamento('0.05'),
      fetchImpl: seller.impl,
    });
    const r = await comprar('http://seller/agenda');
    expect(r).toMatchObject({ status: 'bloqueado' });
  });

  it('erro 5xx depois do pagamento fica indeterminado e continua contando no teto', async () => {
    const o = orcamento('0.05');
    const seller = fakeSeller({ amount: '10000', fail: 500 });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: seller.impl,
    });
    const r = await comprar('http://seller/agenda');
    expect(r).toMatchObject({ status: 'falhou', httpStatus: 500 });
    expect(o.gasto).toBe(0n);
    expect(o.indeterminado).toBe(10_000n);
    expect(o.disponivel).toBe(40_000n);
  });

  it('liquidação pendente (timeout de confirmação) fica indeterminada com o hash', async () => {
    const o = orcamento('0.05');
    const seller = fakeSeller({
      amount: '10000',
      liquidacao: {
        status: 402,
        resposta: {
          success: false,
          errorReason: 'settlement_pending',
          transaction: '0xpendente',
          network: REDE,
        },
      },
    });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: seller.impl,
    });
    const r = await comprar('http://seller/agenda');
    expect(r).toMatchObject({ status: 'falhou', httpStatus: 402 });
    expect(r.status === 'falhou' && r.motivo).toContain('0xpendente');
    expect(o.indeterminado).toBe(10_000n);
    expect(o.disponivel).toBe(40_000n);
  });

  it('resposta 200 paga sem comprovante fica indeterminada, não grátis', async () => {
    const o = orcamento('0.05');
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: fakeSeller({ amount: '10000', liquidacao: { status: 200 } }).impl,
    });
    expect(await comprar('http://seller/agenda')).toMatchObject({ status: 'falhou' });
    expect(o.indeterminado).toBe(10_000n);
  });

  it('liquidação recusada sem transação libera a reserva', async () => {
    const o = orcamento('0.05');
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: fakeSeller({
        amount: '10000',
        liquidacao: {
          status: 402,
          resposta: { success: false, errorReason: 'insufficient_funds', transaction: '' },
        },
      }).impl,
    });
    const r = await comprar('http://seller/agenda');
    expect(r).toMatchObject({
      status: 'falhou',
      motivo: 'liquidação recusada: insufficient_funds',
    });
    expect(o.indeterminado).toBe(0n);
    expect(o.disponivel).toBe(50_000n);
  });

  it('explica a recusa a partir dos cabeçalhos do x402', async () => {
    const liquidacao = new Response('{}', {
      status: 402,
      headers: {
        'PAYMENT-RESPONSE': b64({
          success: false,
          errorReason: 'insufficient_funds',
          errorMessage: 'saldo',
        }),
      },
    });
    expect(await motivoDaFalha(liquidacao)).toBe('liquidação recusada: insufficient_funds (saldo)');
    const verificacao = new Response('{}', {
      status: 402,
      headers: { 'PAYMENT-REQUIRED': b64({ error: 'invalid_exact_evm_payload_signature' }) },
    });
    expect(await motivoDaFalha(verificacao)).toBe(
      'pagamento recusado: invalid_exact_evm_payload_signature',
    );
    expect(await motivoDaFalha(new Response('{}', { status: 402 }))).toBe(
      'recusado sem motivo informado',
    );
    expect(
      await motivoDaFalha(
        new Response('x', { status: 402, headers: { 'PAYMENT-RESPONSE': '%%%' } }),
      ),
    ).toBe('x');
  });

  it('rota grátis não gasta', async () => {
    const o = orcamento('0.05');
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: fakeSeller({ amount: '0', free: true }).impl,
    });
    expect(await comprar('http://seller/ofertas')).toEqual({
      status: 'gratis',
      dados: { ok: true },
    });
    expect(o.extrato).toHaveLength(0);
  });

  it('erro de rede vira falha', async () => {
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: orcamento('0.05'),
      fetchImpl: () => Promise.reject(new Error('offline')),
    });
    expect(await comprar('http://seller/x')).toMatchObject({ status: 'falhou', motivo: 'offline' });
  });

  it('conexão perdida depois de pagar fica indeterminada e continua contando no teto', async () => {
    const o = orcamento('0.05');
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: fakeSeller({ amount: '10000', cair: true }).impl,
    });
    expect(await comprar('http://seller/agenda')).toMatchObject({ status: 'falhou' });
    expect(o.extrato[0]?.status).toBe('indeterminado');
    expect(o.disponivel).toBe(40_000n);
  });

  it('não aceita o cabeçalho X-PAYMENT-RESPONSE da v1', async () => {
    const o = orcamento('0.05');
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: o,
      fetchImpl: fakeSeller({ amount: '10000', v1: true }).impl,
    });
    // Sem comprovante v2 não há confirmação: o valor fica indeterminado (nunca "grátis").
    expect(await comprar('http://seller/agenda')).toMatchObject({ status: 'falhou' });
    expect(o.gasto).toBe(0n);
    expect(o.indeterminado).toBe(10_000n);
  });

  it('o registro da tarefa barra a compra antes da assinatura e espelha a confirmação', async () => {
    const registro = criarRegistroEmMemoria();
    const chave = { userId: 'u', tarefaId: 't' };
    await registro.fixar(chave, { modo: 'dicas', destino: 'santos', pessoas: 1 } as never, {
      teto: 10_000n,
      itens: [],
      origem: 'manual',
    });
    const seller = fakeSeller({ amount: '10000' });
    const comprar = criarComprador({
      signer: account,
      rede: REDE,
      orcamento: orcamento('0.05'),
      registro: registro.gasto(chave),
      fetchImpl: seller.impl,
    });
    expect(await comprar('http://seller/agenda')).toMatchObject({ status: 'pago' });
    expect(await comprar('http://seller/agenda')).toMatchObject({ status: 'bloqueado' });
    expect(seller.calls.filter((c) => c.paid)).toHaveLength(1);
    expect(registro.itens.get('u#t')?.lancamentos).toHaveLength(1);
  });
});
