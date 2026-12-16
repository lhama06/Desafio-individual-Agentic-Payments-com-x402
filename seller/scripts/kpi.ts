/**
 * Roda os 20 casos do KPI nas duas estratégias e imprime a tabela em Markdown.
 * Uso: npm run kpi
 */
import { agente, CASOS, resumir, soBarato } from '../src/kpi/avaliacao.js';

const brl = (v?: number) => (v === undefined ? '—' : `R$ ${v.toFixed(2)}`);
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

const linhas = CASOS.map((c) => ({ c, b: soBarato(c), a: agente(c) }));
console.log('| # | Datas | Pessoas | Objetivo (máx.) | Orçamento | Só barato | Agente |');
console.log('|---|---|---:|---|---:|---|---|');
for (const { c, b, a } of linhas) {
  const fmt = (p: typeof b) =>
    `${p.correto ? '✅' : '❌'} ${p.escolha ?? 'nenhuma'} ${p.escolha ? brl(p.totalBrl) : ''}`.trim();
  console.log(
    `| ${String(c.id)} | ${c.checkin} a ${c.checkout} | ${String(c.hospedes)} | ${c.objetivo} (${String(c.distanciaMaxM)} m) | ${brl(c.orcamentoBrl)} | ${fmt(b)} | ${fmt(a)} |`,
  );
}
const rb = resumir(linhas.map((l) => l.b));
const ra = resumir(linhas.map((l) => l.a));
console.log(
  '\n| Estratégia | KPI (planos que atendem) | Gasto médio (USDC) | Gasto por plano certo (USDC) | Distância média (m) |',
);
console.log('|---|---:|---:|---:|---:|');
for (const [nome, r] of [
  ['Só barato (catálogo)', rb],
  ['Agente (catálogo + disponibilidade dos finalistas)', ra],
] as const) {
  console.log(
    `| ${nome} | ${pct(r.kpi)} (${String(r.corretos)}/20) | ${r.gastoMedioUsdc.toFixed(3)} | ${r.gastoPorPlanoCertoUsdc.toFixed(3)} | ${String(r.distanciaMediaM ?? '—')} |`,
  );
}
