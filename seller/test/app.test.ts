import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  decodeHeader,
  encodeHeader,
  fakeFacilitator,
  NETWORK,
  PAY_TO,
  testApp,
  USDC_BASE_SEPOLIA,
} from './helpers.js';

interface PaymentRequired {
  x402Version: number;
  resource: { url: string };
  accepts: {
    scheme: string;
    network: string;
    amount: string;
    asset: string;
    payTo: string;
    maxTimeoutSeconds: number;
    extra?: Record<string, unknown>;
  }[];
}

const ROTAS = {
  agenda: '/agenda/cotacoes?destino=santos&atracao=passeio-de-barco&data_inicio=2026-12-14&dias=7',
  bilheteria:
    '/bilheteria/cotacoes?destino=santos&atracao=passeio-de-barco&data=2026-12-11&pessoas=4',
  mobilidade:
    '/mobilidade/tempo-de-trajeto?destino=santos&origem=aquario&para=cais-escuna&horario=14:00&modo=a-pe',
};

describe('rotas gratuitas', () => {
  it('GET /health', async () => {
    const res = await request(testApp().app).get('/health');
    expect(res.status).toBe(200);
  });

  it('GET /ofertas publica preço, cobertura e atualização das 3 rotas', async () => {
    const res = await request(testApp().app).get('/ofertas');
    expect(res.status).toBe(200);
    const body = res.body as {
      rede: string;
      recebedor: string;
      ofertas: { rota: string; preco_usdc: string; cobertura: string; atualizacao: string }[];
    };
    expect(body.rede).toBe(NETWORK);
    expect(body.recebedor).toBe(PAY_TO);
    expect(body.ofertas.map((o) => [o.rota, o.preco_usdc])).toEqual([
      ['GET /agenda/cotacoes', '0.01'],
      ['GET /bilheteria/cotacoes', '0.03'],
      ['GET /mobilidade/tempo-de-trajeto', '0.02'],
    ]);
    for (const o of body.ofertas) {
      expect(o.cobertura).not.toBe('');
      expect(o.atualizacao).not.toBe('');
    }
  });

  it('GET /destinos lista pontos e atrações', async () => {
    const res = await request(testApp().app).get('/destinos');
    const body = res.body as { destinos: { id: string; atracoes: { id: string }[] }[] };
    expect(body.destinos[0]?.id).toBe('santos');
    expect(body.destinos[0]?.atracoes.map((a) => a.id)).toContain('passeio-de-barco');
  });
});

describe('rotas pagas sem pagamento: HTTP 402', () => {
  it.each([
    ['agenda', ROTAS.agenda, '10000'],
    ['bilheteria', ROTAS.bilheteria, '30000'],
    ['mobilidade', ROTAS.mobilidade, '20000'],
  ])('%s anuncia preço, rede, ativo e destinatário', async (_nome, rota, amount) => {
    const res = await request(testApp().app).get(rota);
    expect(res.status).toBe(402);
    const required = decodeHeader<PaymentRequired>(res.headers['payment-required']);
    expect(required.x402Version).toBe(2);
    expect(required.accepts).toHaveLength(1);
    expect(required.accepts[0]).toMatchObject({
      scheme: 'exact',
      network: NETWORK,
      amount, // USDC tem 6 casas decimais: 0,01 = 10000
      payTo: PAY_TO,
    });
    expect(required.accepts[0]?.asset.toLowerCase()).toBe(USDC_BASE_SEPOLIA.toLowerCase());
  });
});

describe('validação antes do pagamento', () => {
  it.each([
    ['destino desconhecido', '/agenda/cotacoes?destino=marte&atracao=x&data_inicio=2026-12-14'],
    ['atração desconhecida', '/agenda/cotacoes?destino=santos&atracao=x&data_inicio=2026-12-14'],
    [
      'data inválida',
      '/bilheteria/cotacoes?destino=santos&atracao=passeio-de-barco&data=amanha&pessoas=4',
    ],
    [
      'pessoas fora do limite',
      '/bilheteria/cotacoes?destino=santos&atracao=passeio-de-barco&data=2026-12-11&pessoas=99',
    ],
    [
      'ponto desconhecido',
      '/mobilidade/tempo-de-trajeto?destino=santos&origem=lua&para=aquario&horario=14:00&modo=a-pe',
    ],
    [
      'modo inválido',
      '/mobilidade/tempo-de-trajeto?destino=santos&origem=aquario&para=cais-escuna&horario=14:00&modo=jato',
    ],
    [
      'horário inválido',
      '/mobilidade/tempo-de-trajeto?destino=santos&origem=aquario&para=cais-escuna&horario=25:00&modo=a-pe',
    ],
  ])('%s recebe 400, sem pedir pagamento', async (_nome, rota) => {
    const res = await request(testApp().app).get(rota);
    expect(res.status).toBe(400);
    expect(res.headers['payment-required']).toBeUndefined();
  });
});

describe('rotas pagas com pagamento', () => {
  async function pagar(rota: string, facilitator = fakeFacilitator()) {
    const { app } = testApp(facilitator);
    const first = await request(app).get(rota);
    const required = decodeHeader<PaymentRequired>(first.headers['payment-required']);
    const payload = {
      x402Version: 2,
      resource: required.resource,
      accepted: required.accepts[0],
      payload: {
        signature: '0xdeadbeef',
        authorization: {
          from: '0x2222222222222222222222222222222222222222',
          to: PAY_TO,
          value: required.accepts[0]?.amount,
          validAfter: '0',
          validBefore: '9999999999',
          nonce: `0x${'0'.repeat(64)}`,
        },
      },
    };
    return request(app).get(rota).set('PAYMENT-SIGNATURE', encodeHeader(payload));
  }

  it('entrega o dado e liquida o pagamento', async () => {
    const facilitator = fakeFacilitator();
    const res = await pagar(ROTAS.bilheteria, facilitator);
    expect(res.status).toBe(200);
    expect(facilitator.settled).toHaveLength(1);
    const settle = decodeHeader<{ success: boolean; transaction: string }>(
      res.headers['payment-response'],
    );
    expect(settle).toMatchObject({ success: true, transaction: '0xabc123' });
    const body = res.body as { sessoes: { horario: string; atende_grupo: boolean }[] };
    expect(body.sessoes.length).toBeGreaterThan(0);
  });

  it('agenda e mobilidade também entregam após o pagamento', async () => {
    const agenda = await pagar(ROTAS.agenda);
    expect(agenda.status).toBe(200);
    expect((agenda.body as { dias: unknown[] }).dias).toHaveLength(7);
    const mob = await pagar(ROTAS.mobilidade);
    expect(mob.status).toBe(200);
    expect((mob.body as { duracao_min: number }).duracao_min).toBeGreaterThan(0);
  });

  it('pagamento inválido não entrega o dado nem liquida', async () => {
    const facilitator = fakeFacilitator({ valid: false });
    const res = await pagar(ROTAS.agenda, facilitator);
    expect(res.status).toBe(402);
    expect(facilitator.settled).toHaveLength(0);
  });
});
