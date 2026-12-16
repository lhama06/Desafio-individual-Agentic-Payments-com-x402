/**
 * Regras da senha do Cognito, iguais a `passwordPolicy` em infra/lib/viagens-stack.ts.
 * Se a política mudar lá, mude aqui também (o teste de infra confere os mesmos valores).
 */
export const TAMANHO_MINIMO_SENHA = 12;

export const REGRAS_SENHA: readonly { texto: string; atende: (senha: string) => boolean }[] = [
  {
    texto: `Pelo menos ${String(TAMANHO_MINIMO_SENHA)} caracteres`,
    atende: (s) => s.length >= TAMANHO_MINIMO_SENHA,
  },
  { texto: 'Uma letra minúscula', atende: (s) => /[a-z]/.test(s) },
  { texto: 'Uma letra maiúscula', atende: (s) => /[A-Z]/.test(s) },
  { texto: 'Um número', atende: (s) => /\d/.test(s) },
  { texto: 'Um símbolo (por exemplo ! @ # $ %)', atende: (s) => /[^A-Za-z0-9\s]/.test(s) },
];

/** Regras que a senha ainda não cumpre, na ordem em que aparecem na tela. */
export function regrasPendentes(senha: string): string[] {
  return REGRAS_SENHA.filter((r) => !r.atende(senha)).map((r) => r.texto);
}
