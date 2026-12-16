import { describe, expect, it } from 'vitest';
import { regrasPendentes, TAMANHO_MINIMO_SENHA } from '../src/lib/senha';

describe('regras da senha', () => {
  it('segue a política do Cognito (mínimo 12)', () => {
    expect(TAMANHO_MINIMO_SENHA).toBe(12);
  });

  it('senha só com 10 dígitos falha em tamanho, letras e símbolo', () => {
    expect(regrasPendentes('1234567890')).toEqual([
      'Pelo menos 12 caracteres',
      'Uma letra minúscula',
      'Uma letra maiúscula',
      'Um símbolo (por exemplo ! @ # $ %)',
    ]);
  });

  it('senha que cumpre tudo não tem pendências', () => {
    expect(regrasPendentes('Viagem-Santos2026')).toEqual([]);
  });
});
