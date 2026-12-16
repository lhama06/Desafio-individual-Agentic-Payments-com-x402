# Roteiro do pitch (7 minutos)

Formato pedido pelo mentor: **problema, solução, resultado**, com KPI de negócio e viabilidade. Ensaie em 6 min
para sobrar 1 min de folga. A demo ao vivo tem plano B: vídeo curto gravado antes.

| Tempo | Bloco | O que dizer / mostrar |
|---|---|---|
| 0:00–0:45 | **Problema** | Planejar uma viagem exige juntar informação espalhada: catálogo, vagas, preço final, distância até onde você quer ir. Um agente que só usa dados grátis ou baratos erra (sugere hotel sem vaga ou fora do orçamento). Um agente que compra tudo gasta sem controle. |
| 0:45–1:45 | **Solução** | Agente de viagens que **compra informação por chamada** com x402 (USDC na Base) e decide o que vale a pena comprar. APIs concorrentes: catálogo barato (0,01) para filtrar, disponibilidade premium (0,03) só para os finalistas. Teto de gasto **determinístico** por tarefa, definido só pelo backend: padrão de 0,30 USDC ou o teto manual de Opções avançadas (máx. 0,50). Nem o chat nem o modelo conseguem mudá-lo; só o usuário, pelo botão **Adicionar fundos** do recibo (+0,10/+0,20, até 0,50), e o que ele não usar passa para a próxima tarefa. |
| 1:45–2:30 | **Arquitetura** (1 slide) | Site com login Cognito → API Gateway → Lambda de chat → agente Bedrock (Haiku 4.5) no AgentCore → seller x402 (Express em Lambda). Carteira = chave **KMS secp256k1** (a chave nunca sai da KMS). Teto e saldo por tarefa no DynamoDB com escrita condicional. Liquidação própria pagando gas com outra chave KMS. CDK, deploy manual; CI só lint, testes e SAST. S3 + CloudFront está na IaC, mas a SCP da conta da Academy bloqueia o CloudFront; na demo o site roda local, com o mesmo backend na AWS. |
| 2:30–4:45 | **Demo** | 1) Login. 2) "Quero 2 noites em Santos para 4 pessoas perto da praia do Gonzaga, até R$ 1.500." 3) Mostrar o teto (padrão 0,30) e o agente comprando catálogo + disponibilidade. 4) Fichas com fotos, distância, estrutura e "Ver na fonte". 5) Recibo com cada compra e o link da transação na BaseScan. 6) **Reservar** → cartão de confirmação com escopo → reserva simulada. 7) Cenário do enunciado: teto manual 0,03 em Opções avançadas, a compra de 0,03 + 0,02 é bloqueada antes de assinar. |
| 4:45–5:45 | **Resultado (KPI)** | 20 pedidos sintéticos, mesma regra de decisão: o agente acertou **20/20** planos contra **18/20** do só-barato. Nos 2 erros o só-barato sugeriria um apartamento **sem vaga**. Custo da informação: **US$ 0,036 por plano certo**. Fonte: `docs/kpi.md`. |
| 5:45–6:30 | **Viabilidade** | Liquidação **medida** em US$ 0,00185 por venda (102.808 de gas a 0,006 gwei, transação real da demo; arredondado para US$ 0,002 nas contas). Margem de 77% a 80% por venda; ponto de equilíbrio do seller em ~226 tarefas/mês. Custo do comprador ≈ US$ 0,07 por viagem (informação + Bedrock). Rotas abaixo de 0,01 não valem: a liquidação passaria de 20% do preço. Fonte: `docs/viabilidade.md`. |
| 6:30–7:00 | **Limitações e próximos passos** | Hoje a vitrine tem 6 destinos (Santos, Florianópolis, Rio, Campos do Jordão, Gramado e Bariloche), sem previsão do tempo; reserva e cancelamento são simulados, com política e multa como num fornecedor real. Depois: transporte (ônibus e voo, preço por pessoa e total do grupo), clima com alerta de chuva, câmbio com custo efetivo, fornecedores reais, venda real dos créditos (PIX/cartão) para o botão Adicionar fundos, lembretes. |

## Frases-chave

- "O x402 paga a **informação**; a reserva é simulada e só acontece pelo botão, nunca pelo chat."
- "O modelo escolhe **o que** comprar; o backend decide **se pode** comprar: rede, ativo, destinatário, preço anunciado e saldo do teto, antes de assinar."
- "Se uma liquidação fica sem resposta, o valor fica **indeterminado** e não é reenviado automaticamente."

## Evidências para ter abertas

- Primeira compra real: tx `0x978c50e7…1701` na Base Sepolia (README, Evidências).
- Recibo de uma tarefa da demo com os links da BaseScan.
- Teste 401 (chat sem token) e o cenário do teto 0,03.
