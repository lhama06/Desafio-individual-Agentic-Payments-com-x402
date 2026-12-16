# Viabilidade econômica

Estudo sobre rotas que **existem** no seller e com o **facilitador escolhido** (liquidação própria: o seller paga o
gas com uma chave KMS). Projeção para a **Base Mainnet** em produção. Hipóteses: 1 USDC = US$ 1, ETH = US$ 3.000,
região us-east-1, dados de 13/12/2026. O gas da liquidação foi **medido** em 14/12/2026 numa transação real.

## 1. Custo de liquidação (o que o x402 custa ao seller)

Cada venda é uma chamada `transferWithAuthorization` (EIP-3009) no contrato do USDC, enviada pelo facilitador.

`custo = gas usado × (base fee + priority fee) + taxa de dados L1` ([taxas da Base](https://docs.base.org/chain/fees))

| Item | Valor | Origem |
|---|---:|---|
| Gas usado por liquidação | **102.808** | **medido** (recibo da transação da primeira compra) |
| Preço efetivo do gas | 0,006 gwei | medido (Base Sepolia); piso da Base Mainnet: 0,005 gwei |
| Execução L2 | 6,17 × 10⁻⁷ ETH ≈ **US$ 0,00185** | medido: 102.808 × 0,006 gwei |
| Taxa de dados L1 | ≈ 0 (1,9 × 10⁻¹⁶ ETH) | medido (`l1Fee`); na Mainnet é maior, mas segue uma fração de centavo |
| **Total por liquidação** | **≈ US$ 0,002** (medido US$ 0,00185) | em congestionamento pode subir algumas vezes |

Medição (só leitura, rodada na máquina do paulo em 14/12/2026):

```text
$ npm run custo-gas -- 0x978c50e792b35ebfc5d4b0feda93f10af09ca3feddcc1212974f2b505ec71701
  status:        success
  gas usado:     102808
  preço efetivo: 0.006 gwei
  execução L2:   0.000000616848 ETH
  dados L1:      0.000000000000000188 ETH
  total:         0.000000616848000188 ETH ≈ US$ 0.001851 (ETH a US$ 3000)
```

Transação: [BaseScan](https://sepolia.basescan.org/tx/0x978c50e792b35ebfc5d4b0feda93f10af09ca3feddcc1212974f2b505ec71701).
O gas usado na Base Sepolia é o mesmo da Mainnet (mesmo contrato); só o preço do gas muda. As contas abaixo usam
US$ 0,002 por liquidação (o medido arredondado para cima), então as margens já têm uma pequena folga.

**Alternativa:** o facilitador da CDP cobra US$ 0,001 por liquidação depois de 1.000 grátis por mês e paga o gas
([tarifas CDP](https://docs.cdp.coinbase.com/x402/seller/facilitator)). Na demo ele não foi usado porque os
facilitadores públicos falharam na Base Sepolia (README, Evidências); em produção vale comparar.

## 2. Margem por venda

| Rota | Preço | Liquidação | AWS variável¹ | Fornecedor de dados² | **Margem** |
|---|---:|---:|---:|---:|---:|
| `/agenda/cotacoes` (barata) | 0,010 | 0,002 (20%) | 0,000006 | 0 | **0,008 (80%)** |
| `/hospedagem/catalogo` (barata) | 0,010 | 0,002 (20%) | 0,000006 | 0 | **0,008 (80%)** |
| `/hospedagem/disponibilidade` (premium) | 0,030 | 0,002 (6,7%) | 0,000006 | 0,005 | **0,023 (77%)** |

¹ API Gateway REST (US$ 3,50 por milhão) + Lambda ARM 256 MB por ~0,5 s + uma assinatura KMS (US$ 0,03 por
10 mil). ² *Hipótese* de US$ 0,005 por consulta de disponibilidade em tempo real a um fornecedor de hotelaria; na
demo os dados são simulados.

**Leitura:** a liquidação pesa 20% numa venda de 0,01. Por isso o preço mínimo das rotas fica em 0,01, as rotas
baratas servem para filtrar e a premium (0,03) só é comprada para os finalistas. Abaixo de ~0,005 por chamada o
x402 com liquidação por venda deixa de fazer sentido; o caminho seria liquidar em lote.

## 3. Cenário mensal do seller

Uma tarefa típica de planejamento compra 1 catálogo + 1 disponibilidade (0,04 USDC; o KPI mediu 0,036 em média).

| | 1.000 tarefas/mês | 50.000 tarefas/mês |
|---|---:|---:|
| Receita (× 0,04) | US$ 40,00 | US$ 2.000,00 |
| Liquidação (2 × 0,002) | US$ 4,00 | US$ 200,00 |
| Fornecedor de dados (0,005 por disponibilidade) | US$ 5,00 | US$ 250,00 |
| AWS fixo (logs, DynamoDB, mínimo) | US$ 5,00 | US$ 5,00 |
| KMS (2 chaves × US$ 1) | US$ 2,00 | US$ 2,00 |
| **Resultado** | **+US$ 24,00** | **+US$ 1.543,00** |

**Ponto de equilíbrio:** custo fixo de US$ 7 ÷ margem de US$ 0,031 por tarefa ≈ **226 tarefas por mês**.

**Preço de equilíbrio nos dois volumes** (receita = custo): custo variável de US$ 0,009 por tarefa (2 liquidações
de 0,002 + 0,005 do fornecedor) mais o fixo de US$ 7 dividido pelas tarefas.

| | 1.000 tarefas/mês | 50.000 tarefas/mês |
|---|---:|---:|
| Preço de equilíbrio por tarefa | 0,009 + 7/1.000 = **US$ 0,016** | 0,009 + 7/50.000 = **US$ 0,0091** |
| Equivale, por consulta (2 por tarefa) | US$ 0,008 | US$ 0,0046 |
| Preço praticado por tarefa | US$ 0,04 (2,5× o equilíbrio) | US$ 0,04 (4,4× o equilíbrio) |

## 4. Custo do lado do comprador (por viagem planejada)

| Item | Valor |
|---|---:|
| Informação comprada via x402 (média do KPI) | US$ 0,036 |
| Bedrock Haiku 4.5, perfil US (~20 mil tokens de entrada × US$ 1,10/M + ~1,5 mil de saída × US$ 5,50/M) | ≈ US$ 0,030 |
| KMS (assinaturas) | < US$ 0,0001 |
| **Total** | **≈ US$ 0,07** |

O teto absoluto é 0,50 USDC por tarefa e nenhuma chamada passa de 0,03, bem abaixo do limite de ~US$ 0,50 por
chamada sugerido pelo mentor. Para uma viagem de R$ 600 a R$ 2.100, o custo do agente é inferior a 0,1% do valor.

Fontes: [taxas da Base](https://docs.base.org/chain/fees) · [tarifas CDP](https://docs.cdp.coinbase.com/x402/seller/facilitator) ·
[preço do Haiku 4.5 no Bedrock (perfil US)](https://pi.dev/models/amazon-bedrock/us-anthropic-claude-haiku-4-5-20251001-v1-0) ·
[preços KMS](https://aws.amazon.com/kms/pricing/) · [preços API Gateway](https://aws.amazon.com/api-gateway/pricing/) ·
[preços Lambda](https://aws.amazon.com/lambda/pricing/).
