# Desafio individual · Agentic Payments com x402

Agente de viagens que compra informação via x402 (USDC de teste na Base Sepolia), dentro de um teto de gasto
determinístico, e usa o resultado para planejar a viagem do usuário.

- Especificação: [`docs/especificacao-trilha-viagens.md`](docs/especificacao-trilha-viagens.md)
- Pipeline de qualidade: [`docs/pipeline.md`](docs/pipeline.md)
- Instruções para agentes de código: [`AGENTS.md`](AGENTS.md)

> Todos os dados de negócio (atrações, preços, vagas, trajetos) são **simulados** para a demo.
> O pagamento é real, em USDC de **teste** na Base Sepolia.

## Estrutura

```
seller/    API Express com as rotas pagas da trilha Viagens (x402 v2)
agent/     agente buyer (próximo passo)
infra/     CDK, deploy manual (próximo passo)
docs/      especificação e pipeline
.github/   portões do PR (quality, semgrep, secrets, zizmor, dependency-review, CodeQL)
```

## Seller

| Rota                                 | Preço (USDC) | Papel                                   |
| ------------------------------------ | -----------: | --------------------------------------- |
| `GET /agenda/cotacoes`               |         0,01 | concorrente barato (atualização diária) |
| `GET /bilheteria/cotacoes`           |         0,03 | concorrente premium (vagas agora)       |
| `GET /mobilidade/tempo-de-trajeto`   |         0,02 | complementar                            |
| `GET /ofertas`, `/destinos`, `/health` |       grátis | catálogo de ofertas, destinos e saúde   |

```bash
cd seller
npm ci
cp .env.example .env        # preencha PAY_TO_ADDRESS com a carteira que recebe
npm run check               # format, lint, tipos e testes (o mesmo que a CI)
node --env-file=.env --import tsx src/server.ts
```

Testando o HTTP 402:

```bash
curl -i "http://localhost:4021/bilheteria/cotacoes?destino=santos&atracao=passeio-de-barco&data=2026-12-11&pessoas=4"
# HTTP/1.1 402 Payment Required
# PAYMENT-REQUIRED: <base64 com preço, rede eip155:84532, ativo USDC e destinatário>
```

Parâmetros inválidos recebem `400` **antes** do pedido de pagamento, para o comprador nunca pagar por um erro.
