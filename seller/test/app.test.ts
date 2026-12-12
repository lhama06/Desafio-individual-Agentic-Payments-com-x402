import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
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
  catalogo: '/hospedagem/catalogo?destino=santos&objetivo=praia-gonzaga&hospedes=4',
  disponibilidade:
    '/hospedagem/disponibilidade?destino=santos&ids=stos-chale-mar-azul,stos-hotel-orla-gonzaga,nao-existe&checkin=2027-01-15&checkout=2027-01-17&hospedes=4&objetivo=praia-gonzaga',
};

describe('rotas gratuitas', () => {
  it('GET /health', async () => {
    const res = await request(testApp().app).get('/health');
    expect(res.status).toBe(200);
  });

  it('GET /ofertas publica preço, cobertura e atualização de todas as rotas pagas', async () => {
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
      ['GET /hospedagem/catalogo', '0.01'],
      ['GET /hospedagem/disponibilidade', '0.03'],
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

  it('rota inexistente devolve 404 em JSON, sem página de erro', async () => {
    const res = await request(testApp().app).get('/agenda');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ erro: 'rota_nao_encontrada' });
  });
});

describe('rotas pagas sem pagamento: HTTP 402', () => {
  it.each([
    ['agenda', ROTAS.agenda, '10000'],
    ['bilheteria', ROTAS.bilheteria, '30000'],
    ['mobilidade', ROTAS.mobilidade, '20000'],
    ['catálogo de hospedagem', ROTAS.catalogo, '10000'],
    ['disponibilidade de hospedagem', ROTAS.disponibilidade, '30000'],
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
      maxTimeoutSeconds: 300, // folga para relógio do buyer e liquidação on-chain
    });
    expect(required.accepts[0]?.asset.toLowerCase()).toBe(USDC_BASE_SEPOLIA.toLowerCase());
  });
});

describe('página da fonte simulada', () => {
  it('mostra o registro com o aviso', async () => {
    const res = await request(testApp().app).get('/fontes/stos-chale-mar-azul');
    expect(res.status).toBe(200);
    expect((res.body as { aviso: string }).aviso).toMatch(/Fonte simulada/);
  });

  it('404 para id desconhecido', async () => {
    expect((await request(testApp().app).get('/fontes/x')).status).toBe(404);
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
    ['objetivo desconhecido', '/hospedagem/catalogo?destino=santos&objetivo=lua'],
    [
      'mais de 3 finalistas',
      '/hospedagem/disponibilidade?destino=santos&ids=a,b,c,d&checkin=2027-01-15&checkout=2027-01-17&hospedes=2',
    ],
    [
      'checkout antes do checkin',
      '/hospedagem/disponibilidade?destino=santos&ids=a&checkin=2027-01-17&checkout=2027-01-15&hospedes=2',
    ],
    [
      'mais de 14 noites',
      '/hospedagem/disponibilidade?destino=santos&ids=a&checkin=2027-01-01&checkout=2027-01-20&hospedes=2',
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

  it('catálogo traz distância em linha reta e marca o que não foi verificado', async () => {
    const res = await pagar(ROTAS.catalogo);
    expect(res.status).toBe(200);
    const body = res.body as {
      hospedagens: {
        capacidade: number;
        localizacao: { distancia_objetivo_m: number };
        verificado: { estrutura_completa: boolean };
        fonte: { tipo: string; url: string };
      }[];
    };
    expect(body.hospedagens.length).toBeGreaterThan(3);
    for (const h of body.hospedagens) {
      expect(h.capacidade).toBeGreaterThanOrEqual(4);
      expect(h.localizacao.distancia_objetivo_m).toBeGreaterThan(0);
      expect(h.verificado.estrutura_completa).toBe(false);
      expect(h.fonte.tipo).toBe('simulada');
    }
  });

  it('disponibilidade traz a ficha completa dos finalistas', async () => {
    const res = await pagar(ROTAS.disponibilidade);
    expect(res.status).toBe(200);
    const body = res.body as {
      hospedagens: {
        id: string;
        encontrado: boolean;
        datas?: { noites: number };
        preco?: { total: number; taxas: number };
        estrutura?: { quartos: number; banheiros: number; cozinha: { tipo: string } };
        fotos?: { ilustrativa: boolean }[];
        fonte?: { url: string; consultado_em: string };
      }[];
    };
    const [chale, hotel, inexistente] = body.hospedagens;
    expect(chale).toMatchObject({
      id: 'stos-chale-mar-azul',
      encontrado: true,
      datas: { noites: 2 },
    });
    expect(chale?.estrutura?.cozinha.tipo).toBe('completa');
    expect(hotel?.estrutura?.cozinha.tipo).toBe('nenhuma');
    expect(chale?.preco?.total).toBeGreaterThan(chale?.preco?.taxas ?? 0);
    expect(chale?.fotos).toHaveLength(5);
    expect(chale?.fotos?.every((f) => f.ilustrativa)).toBe(true);
    expect(chale?.fonte?.url).toBe('/fontes/stos-chale-mar-azul');
    expect(inexistente).toEqual({ id: 'nao-existe', encontrado: false });
  });

  it('pagamento inválido não entrega o dado nem liquida, e registra o motivo', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const facilitator = fakeFacilitator({ valid: false });
    const res = await pagar(ROTAS.agenda, facilitator);
    expect(res.status).toBe(402);
    expect(facilitator.settled).toHaveLength(0);
    expect(aviso).toHaveBeenCalledWith(
      'pagamento recusado',
      expect.objectContaining({ status: 402, motivo: 'invalid_signature' }),
    );
    aviso.mockRestore();
  });

  it('liquidação recusada devolve 402 e registra o motivo do facilitador', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const res = await pagar(ROTAS.agenda, fakeFacilitator({ settleError: 'insufficient_funds' }));
    expect(res.status).toBe(402);
    const liquidacao = decodeHeader<{ success: boolean; errorReason: string }>(
      res.headers['payment-response'],
    );
    expect(liquidacao).toMatchObject({ success: false, errorReason: 'insufficient_funds' });
    expect(aviso).toHaveBeenCalledWith(
      'pagamento recusado',
      expect.objectContaining({ motivo: 'insufficient_funds' }),
    );
    aviso.mockRestore();
  });
});
