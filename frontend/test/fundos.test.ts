import { describe, expect, it } from 'vitest';
import {
  bloqueadoPeloLimite,
  mensagemDeErroFundos,
  opcoesDeFundos,
  tetoBase,
  textoDosFundos,
} from '../src/lib/fundos';
import { fichaDesatualizada } from '../src/lib/fichas';
import { mensagemDeErro } from '../src/lib/reserva';

describe('Adicionar fundos', () => {
  it('só ativa os valores que cabem até 0,50 por tarefa', () => {
    expect(opcoesDeFundos('0.30', '0.50')).toEqual([
      { valor: '0.10', cabe: true },
      { valor: '0.20', cabe: true },
    ]);
    expect(opcoesDeFundos('0.40', '0.50')).toEqual([
      { valor: '0.10', cabe: true },
      { valor: '0.20', cabe: false },
    ]);
    expect(opcoesDeFundos('0.50', '0.50').some((o) => o.cabe)).toBe(false);
  });

  it('separa o teto padrão dos fundos do usuário', () => {
    expect(tetoBase('0.40', '0.10')).toBe('0.30');
    expect(tetoBase('0.30', undefined)).toBe('0.30');
  });

  it('mostra o aviso só quando o limite barrou uma compra', () => {
    const l = (status: 'bloqueado' | 'confirmado', motivo?: string) => ({
      id: 1,
      status,
      valorUsdc: '0.02',
      recurso: '/mobilidade/tempo-de-trajeto',
      ...(motivo ? { motivo } : {}),
    });
    expect(
      bloqueadoPeloLimite([l('bloqueado', 'saldo insuficiente: custa 0.02, disponível 0.01 USDC')]),
    ).toBe(true);
    expect(bloqueadoPeloLimite([l('bloqueado', 'rede não permitida: x')])).toBe(false);
    expect(bloqueadoPeloLimite([l('confirmado')])).toBe(false);
    expect(bloqueadoPeloLimite(undefined)).toBe(false);
  });

  it('explica erros e conta no chat o novo limite', () => {
    expect(mensagemDeErroFundos(409, { erro: 'limite_maximo' })).toMatch(/0,50/);
    expect(mensagemDeErroFundos(500, null)).toMatch(/500/);
    const t = textoDosFundos({
      adicionadoUsdc: '0.10',
      tetoUsdc: '0.40',
      disponivelUsdc: '0.25',
      fundosAdicionadosUsdc: '0.10',
      limiteMaximoUsdc: '0.50',
    });
    expect(t).toContain('+0.10 USDC');
    expect(t).toContain('0.40 USDC, de no máximo 0.50');
    expect(t).toContain('próxima tarefa');
  });
});

describe('fichas de cenário anterior', () => {
  const r = { id: 'h1', checkin: '2027-01-10', checkout: '2027-01-17', hospedes: 4 };
  it('desativa Reservar quando datas ou grupo mudaram', () => {
    expect(
      fichaDesatualizada(r, { checkin: '2027-01-10', checkout: '2027-01-17', pessoas: 4 }),
    ).toBe(false);
    expect(
      fichaDesatualizada(r, { checkin: '2027-01-10', checkout: '2027-01-17', pessoas: 2 }),
    ).toBe(true);
    expect(fichaDesatualizada(r, { checkin: '2027-01-12', checkout: '2027-01-17' })).toBe(true);
    expect(fichaDesatualizada(r, {})).toBe(false);
    expect(fichaDesatualizada(r, undefined)).toBe(false);
    expect(mensagemDeErro(409, { erro: 'cenario_desatualizado' })).toMatch(/cenário anterior/);
  });
});
