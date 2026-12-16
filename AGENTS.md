# Instruções para agentes de código

Leia antes de mudar qualquer coisa neste repositório. Vale para pessoas também.

## O projeto

Agente de viagens que compra informação via **x402** (USDC de teste na **Base Sepolia**) dentro de um teto de gasto
determinístico. A especificação completa está em [`docs/especificacao-trilha-viagens.md`](docs/especificacao-trilha-viagens.md):
ela é a fonte da verdade para endpoints, preços, regras de compra e orçamento.

| Pasta     | O que é                                                                 |
| --------- | ----------------------------------------------------------------------- |
| `seller/` | API Express que vende os dados (rotas protegidas pelo middleware x402). |
| `agent/`  | Buyer: carteira KMS, orçamento (teto) e cliente x402. Agente a seguir.  |
| `frontend/` | Next.js estático (S3 + CloudFront): login, chat, fichas e recibo. |
| `infra/`  | CDK (stack única) e `npm run deploy`. Deploy é **manual**, nunca pela CI. |

## Regras que não se negociam

- **Segredos:** nenhuma chave privada, token ou credencial em código, `.env` commitado, logs, prompts ou testes.
  A carteira do buyer é uma chave **AWS KMS** `ECC_SECG_P256K1`; a chave nunca sai da KMS.
- **Teto de gasto:** só o backend define e aplica o teto. Nada que venha do chat ou de argumentos do modelo pode alterá-lo.
  O limite absoluto é 0,50 USDC por tarefa.
- **Antes de assinar** um pagamento: validar rede, ativo, destinatário (allowlist) e valor contra o saldo disponível.
- **Preços** das rotas pagas vêm só de `seller/src/ofertas.ts` (fonte única para o middleware e para `/ofertas`).
- **Dados de negócio são simulados** e determinísticos (mesma entrada, mesma saída). Não chame APIs externas de dados.
- **Deploy:** proibido pela CI. Workflows só fazem lint, testes, build e análise de segurança.

## Como trabalhar

```bash
cd seller && npm ci   # e o mesmo em agent/
npm run check   # o mesmo que a CI roda: format, lint, tipos, testes com cobertura
```

- Commits e títulos de PR em **Conventional Commits** (`feat(seller): ...`). Escopos: `seller`, `agent`, `infra`, `ci`, `deps`, `docs`.
- Toda mudança de comportamento vem com teste. Testes não acessam a rede: use o facilitador falso de `seller/test/helpers.ts`.
- Dependências com versão exata (`.npmrc`: `save-exact`, `ignore-scripts`).
- Escreva código e comentários de domínio em português; nomes de bibliotecas e APIs ficam como são.
- Padrões de AWS vêm do projeto de referência (`lhama06/scholarship-fde-agentic-payments-challenges`, branch
  `fellow/paulo-antonio-desafio-1`): AgentCore com `/ping` + `/invocations` em NDJSON, ZIP Node.js 22 via esbuild,
  Lambdas Node.js 22 ARM64, CDK com prefixo, us-east-1, SSO e IAM sem `*`.
