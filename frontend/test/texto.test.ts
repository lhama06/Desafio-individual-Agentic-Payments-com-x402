import { describe, expect, it } from 'vitest';
import { formatarResposta, trechos } from '../src/lib/texto';

describe('formatação das respostas do agente', () => {
  it('negrito vira trecho marcado, sem asteriscos', () => {
    expect(trechos('Preciso de **duas informações**:')).toEqual([
      { negrito: false, texto: 'Preciso de ' },
      { negrito: true, texto: 'duas informações' },
      { negrito: false, texto: ':' },
    ]);
  });

  it('asterisco sem par fica como texto', () => {
    expect(trechos('a **b')).toEqual([
      { negrito: false, texto: 'a ' },
      { negrito: false, texto: 'b' },
    ]);
  });

  it('listas numeradas e com hífen viram uma lista; item vazio "1." some', () => {
    const b = formatarResposta(
      'Antes:\n\n1. \n1. **Datas**: quando?\n2. Pessoas\n- extra\n# Título\nFim',
    );
    expect(b.map((x) => x.tipo)).toEqual(['paragrafo', 'lista', 'paragrafo', 'paragrafo']);
    const lista = b[1];
    expect(lista?.tipo === 'lista' ? lista.itens.length : 0).toBe(3);
    expect(b[2]).toEqual({ tipo: 'paragrafo', trechos: [{ negrito: false, texto: 'Título' }] });
  });

  it('HTML do modelo continua sendo texto', () => {
    expect(formatarResposta('<img src=x onerror=alert(1)>')).toEqual([
      { tipo: 'paragrafo', trechos: [{ negrito: false, texto: '<img src=x onerror=alert(1)>' }] },
    ]);
  });

  it('tira separadores --- e transforma tabela em linhas', () => {
    const b = formatarResposta(
      'Resumo\n---\n| Item | Valor |\n|------|-------|\n| **Chalé** | R$ 10 |',
    );
    expect(b).toEqual([
      { tipo: 'paragrafo', trechos: [{ negrito: false, texto: 'Resumo' }] },
      { tipo: 'paragrafo', trechos: [{ negrito: false, texto: 'Item · Valor' }] },
      {
        tipo: 'paragrafo',
        trechos: [
          { negrito: true, texto: 'Chalé' },
          { negrito: false, texto: ' · R$ 10' },
        ],
      },
    ]);
  });
});
