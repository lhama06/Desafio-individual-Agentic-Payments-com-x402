import { describe, expect, it } from 'vitest';
import {
  atomicoParaUsdc,
  LIMITE_ABSOLUTO,
  Orcamento,
  rotaDoRecurso,
  usdcParaAtomico,
  type Exigencia,
} from '../src/pagamento/orcamento.js';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SELLER = '0x1111111111111111111111111111111111111111';
const REDE = 'eip155:84532';

const exigencia = (usdc: string, over: Partial<Exigencia> = {}): Exigencia => ({
  network: REDE,
  asset: USDC,
  payTo: SELLER,
  amount: usdcParaAtomico(usdc).toString(),
  ...over,
});

const novo = (teto: string) =>
  new Orcamento({ teto: usdcParaAtomico(teto), rede: REDE, ativo: USDC, recebedores: [SELLER] });

describe('conversão USDC', () => {
  it('ida e volta', () => {
    expect(usdcParaAtomico('0.01')).toBe(10_000n);
    expect(usdcParaAtomico('0.5')).toBe(500_000n);
    expect(atomicoParaUsdc(30_000n)).toBe('0.03');
    expect(atomicoParaUsdc(1_000_000n)).toBe('1.00');
    expect(() => usdcParaAtomico('-1')).toThrow();
  });
});

describe('Orcamento', () => {
  it('cenário do enunciado: teto 0,03, depois de gastar 0,03 a consulta de 0,02 é bloqueada', () => {
    const o = novo('0.03');
    const a = o.reservar('/bilheteria', exigencia('0.03'));
    expect(a.ok).toBe(true);
    if (a.ok) o.confirmar(a.reservaId, '0xabc');
    const b = o.reservar('/mobilidade', exigencia('0.02'));
    expect(b).toEqual({
      ok: false,
      motivo: 'saldo insuficiente: custa 0.02, disponível 0.00 USDC',
    });
    expect(o.gasto).toBe(30_000n);
    expect(o.extrato.map((l) => l.status)).toEqual(['confirmado', 'bloqueado']);
  });

  it('com teto 0,05 as duas compras passam', () => {
    const o = novo('0.05');
    for (const v of ['0.03', '0.02']) {
      const d = o.reservar('/x', exigencia(v));
      expect(d.ok).toBe(true);
      if (d.ok) o.confirmar(d.reservaId, '0x1');
    }
    expect(o.disponivel).toBe(0n);
  });

  it('teto zero desativa compras', () => {
    expect(novo('0').reservar('/x', exigencia('0.01')).ok).toBe(false);
  });

  it('reservas pendentes contam contra o saldo; liberar devolve', () => {
    const o = novo('0.03');
    const a = o.reservar('/x', exigencia('0.02'));
    expect(o.reservar('/y', exigencia('0.02')).ok).toBe(false);
    if (a.ok) o.liberar(a.reservaId, 'falhou');
    expect(o.disponivel).toBe(30_000n);
    expect(() => {
      if (a.ok) o.confirmar(a.reservaId, '0x');
    }).toThrow(/pendente/);
  });

  it.each([
    ['rede', { network: 'eip155:8453' }, /rede/],
    ['ativo', { asset: '0x0000000000000000000000000000000000000001' }, /ativo/],
    ['destinatário', { payTo: '0x9999999999999999999999999999999999999999' }, /destinatário/],
    ['valor', { amount: 'abc' }, /valor/],
    ['valor zero', { amount: '0' }, /valor/],
  ])('bloqueia %s não permitido antes da assinatura', (_n, over, motivo) => {
    const d = novo('0.50').reservar('/x', exigencia('0.01', over));
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.motivo).toMatch(motivo);
  });

  it('recusa teto acima do limite absoluto de 0,50 ou negativo', () => {
    expect(() => novo('0.51')).toThrow(/limite absoluto/);
    expect(LIMITE_ABSOLUTO).toBe(500_000n);
    expect(
      () => new Orcamento({ teto: -1n, rede: REDE, ativo: USDC, recebedores: [SELLER] }),
    ).toThrow(/negativo/);
  });

  it('confere o valor com o preço anunciado da rota', () => {
    const o = new Orcamento({
      teto: 500_000n,
      rede: REDE,
      ativo: USDC,
      recebedores: [SELLER],
      precos: { '/agenda/cotacoes': 10_000n },
    });
    expect(o.reservar('https://api/v1/agenda/cotacoes?x=1', exigencia('0.01')).ok).toBe(true);
    const caro = o.reservar('https://api/v1/agenda/cotacoes', exigencia('0.02'));
    expect(caro.ok).toBe(false);
    expect(caro.ok ? '' : caro.motivo).toContain('preço anunciado');
    expect(o.reservar('/outra', exigencia('0.01'))).toMatchObject({
      ok: false,
      motivo: 'rota sem preço anunciado',
    });
  });

  it('desconta o gasto anterior da tarefa e o valor indeterminado', () => {
    const o = new Orcamento({
      teto: 50_000n,
      rede: REDE,
      ativo: USDC,
      recebedores: [SELLER],
      gastoAnterior: 30_000n,
    });
    expect(o.disponivel).toBe(20_000n);
    const d = o.reservar('/x', exigencia('0.01'));
    if (d.ok) o.marcarIndeterminado(d.reservaId, 'rede');
    expect(o.indeterminado).toBe(10_000n);
    expect(o.disponivel).toBe(10_000n);
    expect(() => novoComAnterior(-1n)).toThrow('negativo');
  });

  it('extrai a rota da URL', () => {
    expect(rotaDoRecurso('https://x.execute-api.com/v1/hospedagem/catalogo?a=1')).toBe(
      '/hospedagem/catalogo',
    );
    expect(rotaDoRecurso('/agenda?x')).toBe('/agenda');
  });
});

function novoComAnterior(gastoAnterior: bigint) {
  return new Orcamento({ teto: 1n, rede: REDE, ativo: USDC, recebedores: [SELLER], gastoAnterior });
}
