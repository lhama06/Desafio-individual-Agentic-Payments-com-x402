import { describe, expect, it } from 'vitest';
import { agente, CASOS, resumir, soBarato } from '../src/kpi/avaliacao.js';

describe('KPI: 20 pedidos sintéticos', () => {
  it('são 20 casos e o resultado é determinístico', () => {
    expect(CASOS).toHaveLength(20);
    expect(CASOS.map(agente)).toEqual(CASOS.map(agente));
  });

  it('o agente nunca erra onde o só-barato acerta e gasta no máximo 0,04 USDC por pedido', () => {
    for (const c of CASOS) {
      const a = agente(c);
      if (soBarato(c).correto) expect(a.correto).toBe(true);
      expect(a.gastoUsdc).toBeLessThanOrEqual(0.04);
    }
    expect(resumir(CASOS.map(agente)).kpi).toBeGreaterThan(resumir(CASOS.map(soBarato)).kpi);
  });
});
