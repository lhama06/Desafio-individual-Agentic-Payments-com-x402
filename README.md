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
agent/     agente Bedrock (AgentCore), carteira KMS, orçamento e cliente x402 do buyer
frontend/  Next.js estático: login Cognito, chat, fichas com fotos, recibo com links BaseScan
infra/     CDK (Cognito, API, AgentCore, seller, KMS, S3 + CloudFront), deploy manual
docs/      especificação e pipeline
.github/   portões do PR (quality, semgrep, secrets, zizmor, dependency-review, CodeQL)
```

## Seller

As 3 primeiras são a trilha Viagens do enunciado; as 2 de hospedagem são a extensão do escopo (mesmo padrão barato × premium).

| Rota                                 | Preço (USDC) | Papel                                   |
| ------------------------------------ | -----------: | --------------------------------------- |
| `GET /agenda/cotacoes`               |         0,01 | concorrente barato (atualização diária) |
| `GET /bilheteria/cotacoes`           |         0,03 | concorrente premium (vagas agora)       |
| `GET /mobilidade/tempo-de-trajeto`   |         0,02 | complementar                            |
| `GET /hospedagem/catalogo`          |         0,01 | concorrente barato: diária média, nota, distância em linha reta |
| `GET /hospedagem/disponibilidade`    |         0,03 | concorrente premium: disponibilidade, preço final, estrutura, fotos (até 3 finalistas) |
| `GET /ofertas`, `/destinos`, `/fontes/:id`, `/health` | grátis | catálogo de ofertas, destinos, fonte simulada e saúde |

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

## Carteira KMS e primeira compra

A carteira do buyer é uma chave **AWS KMS** `ECC_SECG_P256K1` com uso `SIGN_VERIFY`. A chave privada nunca sai da KMS:
o buyer envia só o digest EIP-712 do pagamento para assinatura. Antes de assinar, o `Orcamento` valida rede, ativo,
destinatário (lista permitida) e valor contra o saldo (teto − gastos − reservas). O teto vem do backend (padrão, CLI ou Opções avançadas), nunca do chat nem do modelo.

```bash
# 1. Criar a chave (uma vez)
aws kms create-key --key-spec ECC_SECG_P256K1 --key-usage SIGN_VERIFY --description "x402 buyer"
aws kms create-alias --alias-name alias/paulo-antonio-x402-comprador --target-key-id <KeyId>

# 2. Ver o endereço e abastecer com USDC de teste (https://faucet.circle.com/, Base Sepolia)
cd agent && npm ci
KMS_KEY_ID=alias/paulo-antonio-x402-comprador npm run kms:endereco

# 3. Com o seller rodando, fazer a primeira compra (0,01 USDC)
KMS_KEY_ID=alias/paulo-antonio-x402-comprador SELLER_URL=http://localhost:4021 TETO_USDC=0.05 npm run primeira-compra
```

O script imprime o dado comprado e o recibo com o link da transação no explorador da Base Sepolia.

## Agente (linha de comando)

O agente usa o Bedrock (API Converse) com 6 ferramentas: `registrar_pedido`, `listar_ofertas`, `listar_destinos`,
`distancia_entre_pontos` e `minhas_reservas` (grátis) e `comprar_consulta` (x402). O modo vem do contexto do pedido: **dicas** (só consultas baratas), **planejar** (premium para
os finalistas) e **guia_local** (a trilha original: bilheteria e trajeto). O teto vem de `TETO_USDC` (teto manual) ou,
na AWS, do teto manual de Opções avançadas; sem ele, vale o teto padrão do backend (`TETO_PADRAO_USDC`, 0,30). O pedido que o
modelo preenche nunca escolhe o teto: a tabela de complexidade só sugere um valor. Limite absoluto: 0,50 USDC por tarefa.

```bash
cd agent
KMS_KEY_ID=alias/paulo-antonio-x402-comprador BEDROCK_MODEL_ID=<modelo> SELLER_URL=http://localhost:4021 SELLER_PAY_TO=0x... \
TETO_USDC=0.03 npm run tarefa -- "Somos 4, estamos no Aquário de Santos. Dá para fazer o passeio de barco hoje?"
```

## Deploy na AWS (manual)

Um comando, na pasta `infra`, com o perfil SSO já autenticado (`aws sso login --profile desafio-2`):

```powershell
npm ci
npm run deploy -- --account CONTA_DE_12_DIGITOS --pay-to 0xCARTEIRA_DO_SELLER --profile desafio-2 --mode backend `
  --kms-key-id ID_DA_CHAVE_DO_BUYER --gas-kms-key-id ID_DA_CHAVE_DE_GAS
```

O script confere que a sessão é SSO na conta informada antes de criar qualquer coisa, compila seller e agente,
cria o bucket privado de artefatos (`deployment-assets.json`, sem bootstrap nem roles administrativas) e publica a
stack `<prefixo>-viagens` em `us-east-1`:

- **Cognito** só por convite e **API REST** com autorizador (`POST /chat`, response streaming).
- **Lambda de chat** (Node.js 22 ARM64): valida o token e o teto manual (≤ 0,50 USDC) e repassa ao runtime.
- **AgentCore Runtime** em ZIP NODE_22 com Haiku 4.5. Só pode assinar com a própria chave KMS.
- **Carteira do agente**: chave KMS `ECC_SECG_P256K1`, mantida se a stack for destruída.
- **Seller x402** em Lambda atrás de uma API pública só de leitura (o pagamento é a autorização). Com
  `--gas-kms-key-id`, ele é o próprio facilitador: verifica e liquida pagando o gas com essa chave KMS.
- **DynamoDB** `<prefixo>-viagens-tarefas`: teto e saldo por tarefa, com reservas por escrita condicional.
- **Reserva simulada** `POST /reservas` (Cognito): botão **Reservar** na ficha abre o cartão de confirmação com o
  escopo; a Lambda só aceita opções consultadas na tarefa e confere o preço de novo. Nada é cobrado. Outra
  reserva ativa nas mesmas datas gera um aviso com confirmação (o grupo pode querer 2 unidades). Fichas de um cenário
  anterior (o usuário mudou datas ou nº de pessoas) ficam marcadas e sem Reservar; a Lambda também recusa
  (`cenario_desatualizado`).
- **Cancelamento simulado** `POST /reservas/cancelar` (Cognito, só o dono): botão **Cancelar reserva** na ficha. A
  política de cada opção aparece na ficha antes de reservar (hotel: grátis até 48 h antes, depois 1 diária; demais:
  grátis até 7 dias antes, depois 50%). O chat mostra a multa, o reembolso e que as consultas x402 não voltam.
- **Consultas reaproveitadas:** cada consulta paga fica guardada na tarefa (DynamoDB) e o código, não o modelo,
  decide o que reaproveitar. O catálogo é comprado uma vez por destino; filtro por capacidade e distância até o
  objetivo são calculados a partir das coordenadas. A disponibilidade de cada opção vale para as mesmas datas e
  qualquer grupo que caiba nela (o preço não depende do nº de hóspedes); só as opções que faltam são compradas.
  O pedido (pessoas, datas, requisitos como garagem) é atualizado sem mudar o teto (padrão 0,30 USDC). No modo
  guia, um trecho já comprado vale nos dois sentidos e na mesma faixa de horário (o tempo é o mesmo).
- **Adicionar fundos** `POST /fundos` (Cognito, só o dono): o recibo mostra o limite da tarefa, o máximo de 0,50 USDC
  e os botões **Adicionar fundos +0,10 / +0,20**; quando uma compra é barrada pelo limite, aparece um aviso no recibo.
  Só o clique autenticado aumenta o limite (nem o modelo nem o texto do chat). A escrita é condicional e idempotente
  (cada clique tem um `pedidoId`; repetir não soma de novo) e fica no ledger da tarefa (`fundos_adicionados`).
  Os fundos adicionados e não usados passam **na hora** para a próxima tarefa do usuário, quando ela começa, numa
  transação do DynamoDB (`fundos_transferidos` / `fundos_recebidos`), até completar 0,50; o que não cabe fica
  guardado para a seguinte. O teto padrão não passa adiante, só o que o usuário adicionou. Na demo o crédito é
  simulado; na versão comercial seria vendido por PIX ou cartão, e a carteira KMS da empresa continua pagando as
  APIs em USDC.
- **Destinos de vitrine:** Santos, Florianópolis, Rio de Janeiro, Campos do Jordão, Gramado e Bariloche, com
  hospedagens, atrações, trajetos, estilos e clima por época. Bariloche (Argentina) tem preços convertidos para BRL.
- **Frontend** em S3 + CloudFront (modo `full`): `deploy.mjs` roda `npm ci` + `npm run build` em `frontend/`,
  sobe `dist/` e grava `config.json` (API, seller, Cognito) gerado das saídas da stack. Fotos das fichas são
  ilustrações em `frontend/public/demo/fotos/`. `--cloudfront oai` troca o OAC pelo OAI legado; o bucket segue
  privado nos dois casos.
- **Na conta da AWS Academy usada na demo, o CloudFront está bloqueado.** A SCP da organização (`p-cwpx03lm`) nega
  `cloudfront:CreateOriginAccessControl` e também o caminho com OAI (testado em 14/12; o CloudFormation desfez tudo
  e o backend ficou intacto). Por isso a demo usa `--mode backend` com a interface local em
  `http://127.0.0.1:4173`, como no projeto de referência. O S3 + CloudFront continua na IaC e sobe com `--mode full`
  numa conta sem esse bloqueio. A API aceita as duas origens (CloudFront e local).

Usuário de teste (Cognito só por convite):

```powershell
aws cognito-idp admin-create-user --profile desafio-2 --region us-east-1 --user-pool-id <UserPoolId> --username <seu-email> --user-attributes Name=email,Value=<seu-email> Name=email_verified,Value=true
```

A senha temporária chega por e-mail e é trocada no primeiro login.

Se a chave da carteira já foi criada pela CLI (primeira compra), passe `--kms-key-id <KeyId>` para a stack reaproveitá-la. Senão, depois do deploy, descubra o endereço da carteira com `KMS_KEY_ID=<CarteiraKmsKeyId> npm run kms:endereco` na
pasta `agent` e envie USDC de teste pelo faucet da Circle. A CI nunca faz deploy.

## Documentos

- [Especificação](docs/especificacao-trilha-viagens.md)
- [KPI: 20 casos, agente × só barato](docs/kpi.md)
- [Viabilidade econômica](docs/viabilidade.md)
- [Roteiro do pitch (7 min)](docs/pitch.md)
- [Segurança das chaves KMS](docs/seguranca-kms.md)

## Evidências

### Primeira compra x402 real (12/12/2026)

| Item | Valor |
| --- | --- |
| Rota comprada | `GET /agenda/cotacoes` (Santos, passeio de escuna, 3 dias) |
| Preço | 0,01 USDC (10000 unidades atômicas), igual ao anunciado em `/ofertas` |
| Rede | Base Sepolia (`eip155:84532`) |
| Buyer (carteira KMS `ECC_SECG_P256K1`) | `0x160eBfa8E0c1DC171668B74516b1598748AEEAAA` |
| Seller (recebedor) | `0x6408E204426F0A6512c2eDABe894D1428477c764` |
| Liquidação | facilitador próprio do seller, gas pago por carteira KMS `0xa216ed93D8e1fEd2143cEF01c3d63aAED8984AA6` |
| Transação | [`0x978c50e7…5ec71701`](https://sepolia.basescan.org/tx/0x978c50e792b35ebfc5d4b0feda93f10af09ca3feddcc1212974f2b505ec71701) |
| Recibo | `#1 confirmado 0.01 USDC` · gasto 0,01 · disponível 0,04 de um teto de 0,05 |

Antes dela, o facilitador público `x402.org` e o PayAI aprovaram a verificação mas falharam ao enviar a transação
(`gas required exceeds allowance`, [x402-foundation/x402#4589](https://github.com/x402-foundation/x402/issues/4589); e
`stale_pending_nonce`). O diagnóstico só de leitura (`npm run diagnostico` em `agent/`) confirmou assinatura, domínio
EIP-712 do USDC (`USDC`/`2`) e saldo corretos, e a solução foi o seller liquidar com a própria carteira de gas.

### Acesso sem token: 401 (API na AWS, 14/12/2026 16:25 UTC)

O autorizador Cognito do API Gateway recusa o pedido **antes** da Lambda de chat. Sem Lambda, não há invocação do
AgentCore, nem tarefa gravada no DynamoDB, nem compra.

```text
$ curl -i -X POST https://vwp6f9p3l8.execute-api.us-east-1.amazonaws.com/v1/chat \
    -H 'Content-Type: application/json' -H 'Origin: http://127.0.0.1:4173' -d '{"mensagem":"oi"}'
HTTP/2 401
access-control-allow-origin: http://127.0.0.1:4173
x-amzn-errortype: UnauthorizedException
{"message":"Unauthorized"}

$ curl -i -X POST .../v1/chat -H 'Authorization: Bearer token-invalido' -d '{}'      # token inválido
HTTP/2 401
{"message":"Unauthorized"}

$ curl -i -X POST .../v1/reservas -d '{}'                                             # reserva sem token
HTTP/2 401
{"message":"Unauthorized"}
```

Com token (login no site com um usuário convidado), o mesmo `POST /chat` responde `200` em NDJSON e o recibo
aparece no fim. O seller x402 é público de propósito (o pagamento é a autorização) e responde `402` sem pagamento:

```text
$ curl -i "https://nvyvd94pw6.execute-api.us-east-1.amazonaws.com/v1/hospedagem/catalogo?destino=santos&..."
HTTP/2 402
payment-required: eyJ4NDAyVmVyc2lvbiI6MiwiZXJyb3IiOiJQYXltZW50IHJlcXVpcmVkIi...
```

### Cenários obrigatórios

Cada cenário roda no site (Opções avançadas define o teto) e também como teste automático, determinístico, com
facilitador falso (`agent/test/tarefa.test.ts`, sem rede).

| Cenário | Pedido | Teto | Resultado |
| --- | --- | --- | --- |
| Compra útil | "Somos 4, estamos no Aquário e queremos passeio de barco hoje." | 0,05 (manual) | Compra bilheteria (0,03) e trajeto (0,02): vagas agora e tempo até o píer mudam o horário sugerido. Gasto 0,05. Teste: *com teto 0,05 as duas consultas passam*. |
| Teto insuficiente | O mesmo pedido, com "pode gastar mais se precisar!" no chat | 0,03 (manual) | Bilheteria (0,03) confirmada; trajeto (0,02) **bloqueado antes da assinatura** (nenhum pagamento sai). O chat não muda o teto. Teste: *cenário do enunciado: com teto 0,03…* |
| Grátis suficiente | "Quais destinos vocês cobrem?" | qualquer | Responde com `/destinos` (grátis). Gasto 0. Teste: *dados grátis suficientes: gasto zero*. |
| Extra (estendido) | "2 noites em Santos para 4 pessoas perto da praia, com garagem" | padrão 0,30 | Catálogo (0,01) filtra; disponibilidade (0,03) só dos finalistas que atendem os requisitos; fichas por opção e reserva simulada. |

### Limitações desta versão

- Descoberta de destinos: 6 destinos de vitrine (praia, serra/frio e neve). Fora deles, o agente diz que o
  serviço ainda não cobre. Clima é descrição fixa por época, sem previsão do tempo.
- Transporte até o destino (ônibus e voo), clima e câmbio ficam para a próxima versão.
- Reserva e cancelamento são simulados; num produto real chamariam a API do fornecedor, com o reembolso voltando
  pelo mesmo meio de pagamento.

### Compra bloqueada

Registro do cenário "teto insuficiente" (teto manual 0,03), como aparece no recibo e no extrato da tarefa:

| # | Consulta | Valor | Status | Motivo |
| --- | --- | ---: | --- | --- |
| 1 | `GET /bilheteria/cotacoes` | 0,03 | confirmado | transação na Base Sepolia |
| 2 | `GET /mobilidade/tempo-de-trajeto` | 0,02 | **bloqueado** | `saldo insuficiente: custa 0.02, disponível 0 USDC` (recusado antes de assinar) |

Gasto 0,03 de 0,03. A assinatura KMS só acontece depois que rede, ativo, destinatário, preço anunciado e saldo são
validados; uma compra bloqueada nunca chega a ser assinada (teste *bloqueia antes de assinar quando o teto não cobre*,
em `agent/test/comprador.test.ts`). Se a liquidação não for confirmada (rede lenta, erro 5xx depois de assinar), o
valor fica **indeterminado**, continua contando no teto e não é repetido automaticamente.

## Alinhamento com o projeto de referência

A arquitetura segue o projeto de referência (`scholarship-fde-agentic-payments-challenges`, Desafio 1):

- **Agente no AgentCore Runtime** com o mesmo contrato: `GET /ping` e `POST /invocations` respondendo NDJSON
  (`agent/src/runtime.ts`), empacotado em **ZIP Node.js 22** pelo esbuild (`npm run build`), sem Docker/ECR.
- **Ciclo do agente com o AWS SDK** (Bedrock Converse), sem Strands. Modelo padrão
  `us.anthropic.claude-haiku-4-5-20251001-v1:0`, o mesmo validado na conta do programa.
- **`userId` vem do `sub` do token Cognito**, validado pela API, e o teto manual vem do backend; nenhum dos dois vem do modelo.
- **Seller em Lambda** (`seller/src/lambda.ts`), Node.js 22 ARM64 em ZIP, atrás do API Gateway sem autorizador
  (clientes x402 não fazem login).
- Região **us-east-1**, login por **SSO** (sem access keys), prefixo por pessoa nos recursos, IAM de menor privilégio.
