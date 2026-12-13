# KPI: o agente escolhe melhor quando paga pela informação certa?

**KPI principal (especificação, seção 7):** % de planos de hospedagem que atendem às preferências do viajante
(orçamento total, nº de pessoas, distância máxima até o objetivo e vaga nas datas). Quando nenhuma opção atende,
o plano certo é **avisar** isso, e não sugerir uma opção que vai falhar na reserva.

**Como medir:** os mesmos 20 pedidos sintéticos (Santos, 5 períodos com fim de semana e dia útil, grupos de 2 a 6,
4 objetivos, distância máxima de 1,5 a 5 km, orçamentos apertados e folgados) em duas estratégias de compra:

| Estratégia | O que compra | Como decide |
|---|---|---|
| **Só barato** | `/hospedagem/catalogo` (0,01) | A diária de referência mais barata que cabe no grupo, na distância e no orçamento estimado. Não sabe vagas nem preço final com taxas. |
| **Agente** | catálogo + `/hospedagem/disponibilidade` dos 3 finalistas (0,01 + 0,03) | A opção mais barata **com vaga** e **preço final** dentro do orçamento; se nenhuma cabe, diz isso. |

A verdade de cada caso vem da disponibilidade de todas as hospedagens (dados simulados e determinísticos). O teste
mede a **política de compra** do agente, a mesma regra que o prompt e as ferramentas impõem ao modelo; ele não
mede o texto do modelo. Reproduza com `cd seller && npm run kpi` (teste em `seller/test/kpi.test.ts`).

## Resultado

| # | Datas | Pessoas | Objetivo (máx.) | Orçamento | Só barato | Agente |
|---|---|---:|---|---:|---|---|
| 1 | 2027-01-15 a 2027-01-17 | 2 | praia-gonzaga (1500 m) | R$ 600.00 | ✅ nenhuma | ✅ nenhuma |
| 2 | 2027-01-19 a 2027-01-21 | 5 | aquario (3000 m) | R$ 800.00 | ✅ stos-apto-boqueirao R$ 755.05 | ✅ stos-apto-boqueirao R$ 755.05 |
| 3 | 2027-02-05 a 2027-02-08 | 4 | cais-escuna (5000 m) | R$ 1650.00 | ✅ stos-apto-vila-mathias R$ 956.07 | ✅ stos-apto-vila-mathias R$ 956.07 |
| 4 | 2027-02-10 a 2027-02-11 | 6 | museu-cafe (1500 m) | R$ 700.00 | ✅ nenhuma | ✅ nenhuma |
| 5 | 2027-03-12 a 2027-03-14 | 3 | praia-gonzaga (3000 m) | R$ 600.00 | ❌ stos-apto-vila-mathias R$ 657.71 | ✅ nenhuma |
| 6 | 2027-01-15 a 2027-01-17 | 2 | aquario (5000 m) | R$ 800.00 | ✅ stos-apto-vila-mathias R$ 711.38 | ✅ stos-apto-vila-mathias R$ 711.38 |
| 7 | 2027-01-19 a 2027-01-21 | 5 | cais-escuna (1500 m) | R$ 1100.00 | ✅ nenhuma | ✅ nenhuma |
| 8 | 2027-02-05 a 2027-02-08 | 4 | museu-cafe (3000 m) | R$ 2100.00 | ✅ stos-hotel-centro-historico R$ 835.61 | ✅ stos-hotel-centro-historico R$ 835.61 |
| 9 | 2027-02-10 a 2027-02-11 | 6 | praia-gonzaga (5000 m) | R$ 300.00 | ✅ nenhuma | ✅ nenhuma |
| 10 | 2027-03-12 a 2027-03-14 | 3 | aquario (1500 m) | R$ 800.00 | ✅ stos-pousada-embare R$ 759.46 | ✅ stos-pousada-embare R$ 759.46 |
| 11 | 2027-01-15 a 2027-01-17 | 2 | cais-escuna (3000 m) | R$ 1100.00 | ✅ stos-pousada-embare R$ 744.06 | ✅ stos-pousada-embare R$ 744.06 |
| 12 | 2027-01-19 a 2027-01-21 | 5 | museu-cafe (5000 m) | R$ 1400.00 | ✅ stos-apto-vila-mathias R$ 553.93 | ✅ stos-apto-vila-mathias R$ 553.93 |
| 13 | 2027-02-05 a 2027-02-08 | 4 | praia-gonzaga (1500 m) | R$ 900.00 | ✅ nenhuma | ✅ nenhuma |
| 14 | 2027-02-10 a 2027-02-11 | 6 | aquario (3000 m) | R$ 400.00 | ✅ stos-apto-boqueirao R$ 389.95 | ✅ stos-apto-boqueirao R$ 389.95 |
| 15 | 2027-03-12 a 2027-03-14 | 3 | cais-escuna (5000 m) | R$ 1100.00 | ❌ stos-apto-vila-mathias R$ 657.71 | ✅ stos-pousada-embare R$ 759.46 |
| 16 | 2027-01-15 a 2027-01-17 | 2 | museu-cafe (1500 m) | R$ 1400.00 | ✅ stos-hotel-centro-historico R$ 590.07 | ✅ stos-hotel-centro-historico R$ 590.07 |
| 17 | 2027-01-19 a 2027-01-21 | 5 | praia-gonzaga (3000 m) | R$ 600.00 | ✅ stos-apto-vila-mathias R$ 553.93 | ✅ stos-apto-vila-mathias R$ 553.93 |
| 18 | 2027-02-05 a 2027-02-08 | 4 | aquario (5000 m) | R$ 1200.00 | ✅ stos-apto-vila-mathias R$ 956.07 | ✅ stos-apto-vila-mathias R$ 956.07 |
| 19 | 2027-02-10 a 2027-02-11 | 6 | cais-escuna (1500 m) | R$ 550.00 | ✅ nenhuma | ✅ nenhuma |
| 20 | 2027-03-12 a 2027-03-14 | 3 | museu-cafe (3000 m) | R$ 1400.00 | ✅ stos-hotel-centro-historico R$ 602.69 | ✅ stos-hotel-centro-historico R$ 602.69 |

| Estratégia | KPI (planos que atendem) | Gasto médio (USDC) | Gasto por plano certo (USDC) | Distância média (m) |
|---|---:|---:|---:|---:|
| Só barato (catálogo) | 90% (18/20) | 0.010 | 0.011 | 2135 |
| Agente (catálogo + disponibilidade dos finalistas) | 100% (20/20) | 0.036 | 0.036 | 2123 |

## Leitura

- O agente acertou **20 de 20** e o só-barato **18 de 20**. Nos casos 5 e 15, o só-barato escolheu o
  Apartamento Vila Mathias pela diária de referência, mas ele estava **sem vagas** nessas datas (e, no caso 5, o
  preço final com fim de semana e taxas também passava do orçamento). O usuário seria levado a uma reserva que
  falha. O agente pagou 0,03 a mais pela disponibilidade, viu isso e escolheu outra opção ou avisou que nada cabia.
- Custo da informação: **US$ 0,036 por plano certo** no agente contra US$ 0,011 no só-barato. Em uma viagem de
  R$ 600 a R$ 2.100, a diferença (cerca de R$ 0,14) é desprezível perto de um plano que falha.
- Limite honesto: 7 dos 20 casos não têm opção viável (o certo é avisar), e as duas estratégias acertam esses.
  Com mais destinos e hospedagens, a diferença tende a crescer, porque o catálogo não vê vagas.
