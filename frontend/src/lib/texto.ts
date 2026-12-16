/**
 * Formatação mínima e segura das respostas do agente: parágrafos, listas ("- ", "* ", "1. ") e
 * negrito (**texto**). Devolve só estrutura; o React renderiza como texto, nunca como HTML,
 * então nada do modelo vira marcação executável.
 */
export interface Trecho {
  negrito: boolean;
  texto: string;
}
export type Bloco = { tipo: 'paragrafo'; trechos: Trecho[] } | { tipo: 'lista'; itens: Trecho[][] };

export function trechos(linha: string): Trecho[] {
  const partes = linha.split('**');
  // Parte ímpar é negrito só se o "**" que a abre tiver par; senão fica como texto.
  return partes
    .map((texto, i) => ({ negrito: i % 2 === 1 && i + 1 < partes.length, texto }))
    .filter((t) => t.texto.length > 0);
}

const ITEM = /^\s*(?:[-*•]|\d+[.)])(?:\s+(.*))?$/;
const TITULO = /^\s*#{1,6}\s+/;
const SEPARADOR = /^\s*([-*_]\s*){3,}$/;
const LINHA_TABELA = /^\s*\|.*\|\s*$/;
const DIVISAO_TABELA = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/;

export function formatarResposta(texto: string): Bloco[] {
  const blocos: Bloco[] = [];
  for (const bruta of texto.split(/\r?\n/)) {
    if (SEPARADOR.test(bruta) || DIVISAO_TABELA.test(bruta)) continue;
    let linha = bruta.replace(TITULO, '').trimEnd();
    // Linha de tabela vira uma linha de texto com as células separadas por " · ".
    if (LINHA_TABELA.test(linha)) {
      linha = linha
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(' · ');
    }
    const item = ITEM.exec(linha);
    if (item) {
      const conteudo = (item[1] ?? '').trim();
      if (!conteudo) continue; // "1." vazio, que o modelo às vezes repete
      const ultimo = blocos.at(-1);
      if (ultimo?.tipo === 'lista') ultimo.itens.push(trechos(conteudo));
      else blocos.push({ tipo: 'lista', itens: [trechos(conteudo)] });
    } else if (linha.trim()) {
      blocos.push({ tipo: 'paragrafo', trechos: trechos(linha.trim()) });
    }
  }
  return blocos;
}
