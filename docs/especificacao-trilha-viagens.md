# Especificação · Trilha Viagens estendida ("Roteiro Inteligente")

Status: rascunho v1.1 · Enquadramento: demo de um produto comercial real (10/12/2026) · Autor: paulo · Antes de codar, validar os itens marcados com ⚠️ com o mentor Gabriel.

## 1. Problema e proposta

**Quem decide o quê.** Um viajante quer ir a um destino (ex.: praia de Santos) e precisa decidir *quando* ir, *onde* ficar, *como* chegar e *o que* fazer, dentro de um orçamento em reais e de suas preferências (nº de pessoas, distância até o objetivo, tolerância a chuva).

**Hoje.** A pessoa abre vários sites, escolhe o hotel mais barato ou o primeiro bem avaliado, não confere clima nem distância real até a praia e descobre problemas lá.

**Proposta.** Um agente que ajuda a decidir e planejar a viagem e compra, via x402, só a informação que muda a decisão. **O modo é escolhido pelo contexto do que o usuário escreve** (enquadramento enviado ao Gabriel em 11/12):

| Modo | Pedido típico | Consultas que usa | O que o agente entrega |
|---|---|---|---|
| **1 · Dicas** | "Quero dicas para uma viagem de praia em Santos." | Só as **baratas** (`/agenda/cotacoes`, `/hospedagem/catalogo`) ou nenhuma | Dicas gerais: faixa de preço de hospedagem e atrações, melhores dias para economizar. Custo baixo. |
| **2 · Planejar viagem** | "Quero ir a Santos de 16 a 18/01, 4 pessoas, até R$ 1.500, perto da praia." | As **premium** para os finalistas (`/hospedagem/disponibilidade`, `/bilheteria/cotacoes`) + `/mobilidade` quando muda a escolha | Plano completo com hospedagem ranqueada por preço e distância até o objetivo, atrações e custos; **reserva simulada** após confirmação. |
| **3 · Guia local agora** | "Estou no Aquário de Santos agora, somos 4. O que dá para fazer hoje?" | A **trilha original**: `/bilheteria/cotacoes` (vagas agora), `/mobilidade/tempo-de-trajeto`, `/agenda/cotacoes` se for para outro dia | Atividades com vagas para o grupo e horário que cabe no trajeto. |

Os modos se encadeiam: as dicas podem virar um plano, e um plano pode terminar com o guia local no dia.

**Escopo pedido ao Gabriel:** os 3 endpoints da trilha intactos + **2 extras** (`/hospedagem/catalogo`, barato, e `/hospedagem/disponibilidade`, premium). Os demais módulos da seção 2.1 (transporte, clima, câmbio, guia, eventos) ficam como evolução do produto e só entram se houver tempo e aprovação.

## 2. Princípio de estrutura: núcleo da trilha + módulos no mesmo formato

O enunciado exige **os três endpoints pagos da trilha Viagens**. Eles ficam intactos e são o núcleo da demo e dos cenários obrigatórios:

| Endpoint (núcleo, obrigatório) | Preço (USDC) | Papel |
|---|---:|---|
| `GET /agenda/cotacoes` | 0,01 | Concorrente barato: sessões e preços de atrações por data, atualização diária. |
| `GET /bilheteria/cotacoes` | 0,03 | Concorrente premium: preço final, horário e vagas agora. |
| `GET /mobilidade/tempo-de-trajeto` | 0,02 | Complementar: duração entre dois pontos por horário e meio de transporte. |

As extensões do paulo entram como **módulos que repetem esse formato**: um fornecedor barato e menos preciso, um premium e mais preciso e, quando faz sentido, um complementar. O `/mobilidade/tempo-de-trajeto` é reaproveitado e passa a medir também hotel → praia. ⚠️ *Confirmar com o Gabriel que endpoints extras são aceitos desde que os três do núcleo existam.*

### 2.1 Módulos estendidos

| Módulo | Endpoint | Preço (USDC) | Informação vendida | Quando vale a pena |
|---|---|---:|---|---|
| Hospedagem | `GET /hospedagem/catalogo` | 0,01 | Hotéis, chalés e apartamentos: tipo, diária média, capacidade, nota média, distância em linha reta até pontos de interesse e 1 foto de capa. Atualização diária. | Datas flexíveis, triagem inicial. |
| Hospedagem | `GET /hospedagem/disponibilidade` | 0,03 | Disponibilidade real para as datas e nº de hóspedes, preço final com taxas, política de cancelamento, **estrutura completa** (quartos, camas, banheiros, cozinha, comodidades) e **galeria de fotos** (seção 3.3). | Data fixa e grupo definido, antes de reservar. |
| Transporte | `GET /transporte/tarifas` | 0,01 | Ônibus e voos (nacionais e internacionais) por rota e dia: faixa de preço por pessoa, horários típicos de partida, duração média, nº de escalas, empresas. Atualização diária. | Comparar dias e modais com datas flexíveis (planejamento futuro) e triagem inicial. |
| Transporte | `GET /transporte/assentos` | 0,03 | Para a data escolhida: cada opção com empresa, horário de partida e chegada, duração, escalas/conexões, assentos disponíveis, preço final por pessoa e **total do grupo** (com taxas e bagagem). | Data fixa e grupo definido, só para os finalistas, antes de reservar. |
| Clima | `GET /clima/historico` | 0,01 | Médias mensais: dias de chuva, temperatura, temperatura da água. | Viagem a mais de 10 dias ou sem data. |
| Clima | `GET /clima/previsao` | 0,02 | Previsão diária até 10 dias com alertas (chuva forte, granizo, ressaca). | Viagem nos próximos 10 dias. |
| Guia | `GET /guia/pontos` | 0,01 | Atrações e restaurantes: categoria, faixa de preço, nota média (1–5) e nº de avaliações. | Lista geral, usuário sem exigência. |
| Guia | `GET /guia/avaliacoes` | 0,03 | Distribuição de estrelas, comentários recentes resumidos, horários de pico, opções (vegano, acessível, kids). | Usuário com restrição ou empate entre finalistas. |
| Eventos | `GET /eventos/calendario` | 0,02 | Feriados, festivais, shows e eventos que mudam lotação e preço. | Escolha de época (evolução). |
| Câmbio | `GET /cambio/referencia` | 0,01 | Cotação comercial de referência do dia (ex.: EUR/BRL), atualização diária. | Comparar opções em moedas diferentes, planejamento futuro. |
| Câmbio | `GET /cambio/custo-efetivo` | 0,02 | Custo efetivo em reais por forma de pagamento (cartão internacional, conta global, espécie), com spread e IOF vigente. | Antes de reservar algo em moeda estrangeira, quando a forma de pagamento muda o vencedor. |

**Exemplo de câmbio.** Em Lisboa, o hotel A custa € 90 a diária e o B custa R$ 520 numa plataforma brasileira. Pela cotação de referência, A parece mais barato. Com cartão internacional, spread e IOF, A pode passar de B. Se a diferença na referência já é grande, o agente não compra o custo efetivo.

Todos os preços ficam entre 0,01 e 0,03 USDC, muito abaixo do limite de ~US$ 0,50 por chamada.

### 2.2 Rotas gratuitas

- `GET /ofertas`: catálogo público de cada endpoint com preço, cobertura (cidades, horizonte de datas), frequência de atualização e exemplo de resposta. Exigido pelo enunciado ("publique gratuitamente preço, cobertura e atualização").
- `GET /destinos`: lista de destinos e pontos de objetivo cadastrados (ex.: "Praia do Gonzaga", "Aquário de Santos") com coordenadas.
- `GET /fontes/{id}`: página da fonte simulada de cada registro (ver seção 3.3), para o usuário conferir os dados.
- `POST /reservas` (simulada, sem x402): na API autenticada (Cognito), não no seller público. Grava uma reserva fictícia de hospedagem na tarefa do usuário. Só aceita itens que o agente consultou na tarefa (`/hospedagem/disponibilidade`, gravados como `ofertas`), recalcula preço e disponibilidade e recusa se mudou (409). Idempotente por `reservaId`. Transporte fica para a próxima versão (o seletor de escopo mostra a opção desabilitada). ⚠️ *A "compra" do hotel é simulada; o x402 paga a informação, não o hotel.*

### 2.3 Dados e cobertura

Destinos: **qualquer lugar do mundo**, incluindo voos internacionais (decisão do paulo, 10/12).

- **Destinos de vitrine (curados):** 6 a 8 destinos com dados ajustados à mão para os cenários da demo e para os 20 casos do KPI, por exemplo Santos, Rio de Janeiro, Florianópolis, Buenos Aires, Lisboa, Cancún.
- **Qualquer outro destino:** o seller gera dados sintéticos de forma determinística, usando o nome da cidade como semente (mesma cidade, mesma resposta). As coordenadas vêm de geocodificação, e os hotéis e pontos são distribuídos em volta dos pontos de objetivo.
- **Moeda:** hospedagens e serviços no exterior vêm na moeda local (ex.: diária em euro em Lisboa). O agente sempre mostra ao usuário o **custo total em reais**, convertido pelo módulo de câmbio (seção 2.1).
- **Hotéis, voos, ônibus, atrações, restaurantes e eventos:** sintéticos. Dados reais (ex.: Amadeus, Booking) ficam como próximo passo, porque exigem cadastro e têm limites.

### 2.4 Fontes de dados: demo simulada, produção licenciada (decisão do paulo, 10/12)

**Enquadramento:** o projeto é a demo de um **produto comercial real**. **Na demo, todos os dados de negócio são simulados**, incluindo clima e câmbio. Nenhuma API externa de dados é chamada. Para a versão real, cada dado tem um fornecedor de produção com licença comercial, e o custo dele entra na viabilidade (seção 8).

**Fornecedores plugáveis.** O seller define interfaces (`WeatherProvider`, `FxProvider`, `LodgingProvider`, `TransportProvider`). A demo usa a implementação `Synthetic` de cada uma. A troca para produção é feita por configuração (`DATA_PROVIDER_*`), com a chave no Secrets Manager, sem mudar o restante do código.

| Dado | Demo (agora) | Versão real (produção) |
|---|---|---|
| Previsão do tempo e clima histórico | Simulado, determinístico, com cenários de chuva e granizo prontos | **Plano pago da Open-Meteo, API Professional**: US$ 99/mês, 5 milhões de chamadas, inclui previsão, histórico e geocodificação. O Standard (US$ 29) não tem histórico. Dados em CC-BY 4.0, que permite uso comercial com atribuição. |
| Câmbio | Simulado (cotações fixas por moeda e data) | PTAX do Banco Central (dados abertos públicos, sem custo de dados), via Frankfurter auto-hospedado ou direto na API do BCB |
| IOF e spread | Regras fixas: IOF de 3,5% (Decreto 12.499/2025) e spread por meio de pagamento | Iguais, atualizados por configuração |
| Hotéis e transporte | Simulado | Provedor licenciado (ex.: Amadeus ou parceiros de afiliados), com custo por chamada |

⚠️ *Antes da apresentação, confirmar o preço atual da Open-Meteo e a permissão de revenda via API (info@open-meteo.com), e a licença de reuso comercial dos dados abertos do BCB.*

**O que o seller acrescenta** (o que justifica cobrar via x402): no clima, alertas por regras fixas (chuva forte, granizo/tempestade, vento) e um "índice de dia de praia"; no histórico, médias mensais e o melhor mês; no câmbio, a conversão para reais e o custo efetivo por forma de pagamento. Cada resposta informa a fonte (`fonte: "sintetico"` na demo).

**Divisão básico × premium no clima.** Mantida com os dois endpoints pagos: `/clima/historico` (0,01) e `/clima/previsao` (0,02). Não haverá clima "bruto grátis": em produção, cada chamada ao fornecedor tem custo, e uma rota grátis consumiria a cota sem receita. O gratuito fica só no `/ofertas`.

**Em produção:** cache no seller (previsão 1 h, histórico 30 dias, câmbio até a próxima PTAX), para reduzir o custo por chamada, e retorno com `degradado: true` se a fonte falhar.

## 3. Como o agente escolhe o que comprar

O agente segue regras determinísticas em código (o modelo propõe, o backend decide se a compra é permitida):

**Compra autônoma dentro do teto** (decisão do paulo, 10/12): o agente compra as consultas pagas sozinho, sem pedir aprovação a cada uma. Ele avisa no chat o que está consultando e por quê, e cada compra aparece na hora no painel de orçamento. A aprovação do usuário só é pedida quando o teto calculado acaba (seção 4.2).

1. **Consulta grátis primeiro.** Lê `/ofertas` e `/destinos`. Se o pedido já é respondível sem dado pago (ex.: "qual é a praia mais perto do Aquário?"), responde e gasta zero.
2. **Horizonte de data decide o clima.** Data a mais de 10 dias ou sem data → `/clima/historico` (0,01). Data em até 10 dias → `/clima/previsao` (0,02). Prever chuva para daqui a 2 meses não existe, então comprar a previsão seria desperdício.
3. **Flexibilidade decide barato vs premium.** Datas flexíveis → `catalogo`/`tarifas`/`agenda`. Data fixa e grupo definido → `disponibilidade`/`assentos`/`bilheteria`, e só para os **finalistas** (top 3 do catálogo).
4. **Valor da informação.** O agente só compra um dado complementar se ele pode mudar a escolha. Ex.: se o hotel mais barato também é o mais perto da praia, não compra `/mobilidade`. Se dois finalistas diferem menos de R$ 80 e um está a 200 m e outro a 1,5 km, compra o tempo de trajeto até a praia.
5. **Clima como alerta, não como veto.** Se a previsão traz chuva forte ou granizo em mais da metade dos dias, o agente avisa e pede decisão ("manter, mudar a data ou ver alternativas"), sem cancelar sozinho.
6. **Moeda estrangeira.** Compara tudo em reais. Compra `/cambio/custo-efetivo` só quando a diferença entre finalistas na cotação de referência é menor que a margem de spread + IOF (ex.: 8%).
7. **Reserva só com confirmação explícita** do usuário na interface (botão), nunca por texto do modelo, com o escopo inferido da conversa (seção 3.4).

### 3.1 Distância até o objetivo

Pontuação de cada hospedagem: `score = w_preço · preço_norm + w_dist · distância_norm + w_nota · (1 − nota_norm)`, com pesos ajustáveis pelo usuário ("prefiro perto da praia" aumenta `w_dist`). A distância em linha reta já vem no catálogo (incluída nos 0,01) e, para os finalistas, em minutos a pé via `/mobilidade/tempo-de-trajeto`.

### 3.2 Transporte: preço, total e programação

Para cada trecho (ida, volta, conexões), o agente monta e mostra ao usuário:

- **Preço:** por pessoa e **total do grupo** em reais, com taxas e bagagem (convertido pelo câmbio quando a tarifa é em moeda estrangeira).
- **Programação:** empresa, partida e chegada (horário local), duração, escalas ou conexões e o terminal (rodoviária ou aeroporto).
- **Tempo porta a porta:** soma o deslocamento até o terminal e do terminal até a hospedagem, via `/mobilidade/tempo-de-trajeto`, quando isso pode mudar a escolha entre ônibus e avião.
- **Encaixe no plano:** chegada compatível com o check-in e com o primeiro compromisso do roteiro. Uma chegada às 23h num dia de praia é sinalizada.

Regras de escolha:
1. Com data flexível ou distância curta (ex.: São Paulo → Santos), `tarifas` (0,01) basta para recomendar o modal e o horário típico.
2. Com data fixa, compra `assentos` (0,03) só para a rota e o dia escolhidos, e compara as 2 ou 3 melhores opções por **custo total do grupo + tempo porta a porta**.
3. Entre ônibus e avião, o agente explica a troca. Por exemplo: *"O voo custa R$ 380 a mais para 4 pessoas e economiza 5 h."* A decisão é do usuário.

O resumo final da viagem traz a **programação completa** (ida, estadia e volta, com horários) e o **custo total em reais** (transporte + hospedagem + câmbio), separado do gasto em informação (USDC).

### 3.3 Apresentação em fichas individuais (pedido do paulo, 11/12)

Sempre que o agente apresenta opções (hospedagens, trechos de transporte, atrações, restaurantes), ele mostra **uma ficha por opção**, e não uma tabela comparativa única. Acima das fichas fica uma linha com a recomendação e o porquê (*"Recomendo o Chalé Mar Azul: R$ 90 mais caro, mas a 3 min da praia"*). Abaixo, um botão **Comparar** abre a tabela lado a lado para quem quiser.

**Ficha de hospedagem.** Todos os campos que o agente usou na decisão, mais a estrutura do local:

| Bloco | Campos |
|---|---|
| Cabeçalho | Nome, tipo (hotel, chalé, apartamento, pousada), selo "Recomendado" quando for o caso |
| Fotos | Carrossel com fachada, quartos, banheiro, cozinha e vista (capa no catálogo, galeria na disponibilidade) |
| Preço | Diária e **total da estadia em reais** para o grupo, com taxas; moeda original e custo efetivo quando for no exterior |
| Localização | Distância e minutos a pé até o objetivo (ex.: "4 min a pé da Praia do Gonzaga"), bairro |
| Estrutura | Quartos, camas por tipo (casal, solteiro, sofá-cama), banheiros, capacidade máxima, área em m², cozinha (completa, compacta ou nenhuma) e itens (fogão, geladeira, micro-ondas, utensílios) |
| Comodidades | Ar-condicionado, Wi-Fi, estacionamento (vagas), piscina, churrasqueira, roupa de cama e banho, aceita pets, acessibilidade |
| Avaliações | Nota (1–5), nº de avaliações, 2 ou 3 destaques de comentários (pontos fortes e pontos de atenção) |
| Condições | Check-in e check-out, política de cancelamento, disponibilidade confirmada para as datas |
| Fonte | Nome do fornecedor, data e hora da consulta e o link **Ver na fonte** |
| Ações | **Reservar** (simulada, só com clique), **Ver no mapa**, **Comparar** |

Fichas montadas só com dados do catálogo (0,01) mostram o que existe e marcam "Estrutura completa e disponibilidade não verificadas". Isso deixa claro o que o dado premium acrescenta, e é um bom exemplo para a apresentação.

**Exemplo de resposta de `/hospedagem/disponibilidade` (um item):**

```json
{
  "id": "stos-chale-mar-azul",
  "nome": "Chalé Mar Azul",
  "tipo": "chale",
  "disponivel": true,
  "datas": { "checkin": "2027-01-16", "checkout": "2027-01-18", "noites": 2 },
  "hospedes": 4,
  "preco": { "moeda": "BRL", "diaria": 420.0, "taxas": 60.0, "total": 900.0 },
  "localizacao": { "bairro": "Gonzaga", "lat": -23.967, "lon": -46.333,
                   "distancia_objetivo_m": 280, "objetivo": "Praia do Gonzaga" },
  "estrutura": {
    "quartos": 2,
    "camas": [{ "tipo": "casal", "qtd": 1 }, { "tipo": "solteiro", "qtd": 2 }],
    "banheiros": 2, "capacidade_max": 5, "area_m2": 75,
    "cozinha": { "tipo": "completa", "itens": ["fogao", "geladeira", "micro-ondas", "utensilios"] }
  },
  "comodidades": ["ar-condicionado", "wifi", "estacionamento:1", "churrasqueira", "roupa-de-cama"],
  "avaliacoes": { "nota": 4.7, "total": 212,
                  "destaques": ["Vista para o mar", "Cozinha bem equipada", "Rua barulhenta à noite"] },
  "condicoes": { "checkin": "14:00", "checkout": "11:00", "cancelamento": "Grátis até 48 h antes" },
  "fotos": [
    { "url": "https://<cdn>/demo/fotos/chale/fachada-01.webp", "legenda": "Fachada", "ilustrativa": true },
    { "url": "https://<cdn>/demo/fotos/chale/quarto-01.webp", "legenda": "Quarto de casal", "ilustrativa": true }
  ],
  "fonte": {
    "tipo": "simulada",
    "nome": "Fornecedor simulado (demo)",
    "url": "https://<api-seller>/fontes/stos-chale-mar-azul",
    "consultado_em": "2027-01-10T14:02:00Z"
  }
}
```

**Fotos na demo:** um banco pequeno de imagens **ilustrativas** por tipo de imóvel e cômodo (geradas ou de banco de imagens com licença livre), guardado no S3 e servido pelo CloudFront. O seller sorteia as fotos de forma determinística por imóvel. A ficha mostra o aviso "Imagem ilustrativa". Na versão real, as fotos vêm do fornecedor licenciado.

**Link para a fonte (pedido do paulo, 11/12).** Toda opção vinda de uma fonte definida (hospedagem, voo, ônibus, atração, restaurante, clima, câmbio) traz o objeto `fonte` com `tipo`, `nome`, `url` e `consultado_em`. A ficha mostra "Fonte: <nome> · consultado às <hora>" e o link **Ver na fonte**, que abre em nova aba.

- **Na demo (honestidade):** os dados são simulados, então o link **não aponta para sites reais** nem para uma marca inventada que pareça real. Ele abre uma página do próprio seller, `GET /fontes/{id}` (rota grátis), que mostra o registro original completo com uma faixa fixa: *"Fonte simulada: dados fictícios gerados para demonstração"*. Assim o usuário consegue conferir de onde veio cada informação, e ninguém é enganado. A ficha também mostra o selo "Dado simulado".
- **Na versão real:** `url` é o link direto do anúncio no fornecedor licenciado (ex.: a página do chalé, do voo ou do restaurante), e `nome` é o nome do fornecedor. Clima e câmbio apontam para a Open-Meteo e o Banco Central.
- **Segurança:** o frontend só mostra links de domínios numa lista permitida (configuração do backend), com `rel="noopener noreferrer"`. Links que o modelo escrever no texto não viram botão: o link vem só do campo `fonte.url` devolvido pelo seller.

**Outras fichas, no mesmo padrão:**
- **Transporte:** empresa, modal, partida e chegada, duração, escalas, assentos restantes, preço por pessoa e total do grupo, bagagem, tempo porta a porta.
- **Atração:** foto, horário da sessão, vagas, preço por pessoa e total, duração, tempo de trajeto desde o ponto anterior.
- **Restaurante:** foto, culinária, faixa de preço, nota e destaques de comentários, opções (vegano, kids, acessível), distância do hotel.

**Frontend.** Componente `OptionCard` genérico (cabeçalho, carrossel, blocos de chave e valor, ações), com variantes `LodgingCard`, `TransportCard`, `AttractionCard` e `RestaurantCard`. O agente devolve as opções como **dados estruturados** (JSON validado por schema) junto com o texto, e o frontend renderiza as fichas. O modelo não gera HTML. Em tela larga, as fichas ficam lado a lado (até 3); no celular, viram um carrossel horizontal.

### 3.4 Escopo da reserva e confirmação (pedido do paulo, 11/12)

**Inferência do escopo.** Pelo contexto da conversa, o agente entende o que o usuário quer reservar: **hospedagem + transporte**, **só hospedagem** ou **só transporte**. Exemplos de sinais:
- *"Já tenho as passagens, só preciso de onde ficar"* → só hospedagem.
- *"Vou ficar na casa de um amigo em Bariloche"* → só transporte.
- *"Planeja tudo para a gente"* → hospedagem + transporte.
- Sem sinal claro → o agente **pergunta** uma vez, em vez de adivinhar.

O escopo é gravado como um campo estruturado da tarefa (`escopo_reserva: "hospedagem" | "transporte" | "ambos"`). Ele também orienta o resto: o agente **não compra** dados de transporte se o escopo é só hospedagem, e o cálculo do teto (seção 4.1) só soma os itens do escopo.

**Cartão de confirmação.** Antes de reservar, o agente mostra um cartão com exatamente o que entendeu:

- Uma frase de escopo no topo: *"Entendi que você quer reservar **o chalé e o voo de ida e volta**."*
- Cada item escolhido, na forma resumida da ficha: nome, datas e horários, nº de pessoas, preço por item em reais, condições (cancelamento, bagagem) e o link **Ver na fonte**.
- O **total em reais** (e a moeda original com o custo efetivo, quando for no exterior).
- Um seletor para **trocar o escopo** antes de confirmar: "Chalé + transporte", "Só chalé" ou "Só transporte". Ao trocar, o cartão recalcula os itens e o total na hora.
- Os botões **Confirmar reserva** e **Voltar e ajustar**.

**Regras do backend:**
- A reserva só acontece pelo botão **Confirmar reserva**, que chama `POST /reservas` com o token Cognito. Mensagens no chat ("pode reservar", "confirma") **não** reservam nada: o agente responde mostrando o cartão.
- O backend só aceita itens que vieram de respostas do seller nessa tarefa (pelo `id`), confere de novo o preço e a disponibilidade e recusa se algo mudou, pedindo nova confirmação.
- Cada confirmação fica no log da tarefa (quem, quando, escopo, itens e total). A reserva continua simulada na demo.

### 3.5 Recibo da tarefa (pedido do paulo, 11/12)

Ao fim de cada tarefa, o agente mostra um **recibo das consultas pagas**, separado do custo da viagem em reais:

| # | Endpoint | Para quê | Preço (USDC) | Transação |
|---|---|---|---:|---|
| 1 | `/clima/previsao` | Ver chuva e neve em Bariloche na semana escolhida | 0,02 | [ver no explorer](https://sepolia.basescan.org/tx/<hash>) |
| 2 | `/hospedagem/disponibilidade` | Confirmar vagas e estrutura dos 3 chalés finalistas | 0,03 | [ver no explorer](https://sepolia.basescan.org/tx/<hash>) |
| … | | | | |

- **Totais:** teto da tarefa (e como foi calculado), aprovações extras do usuário (se houve), **total gasto** e **saldo não usado**. O saldo não usado não é cobrado: o teto é um limite, não um pré-pagamento.
- **Compras bloqueadas:** consultas que o backend barrou por falta de saldo aparecem numa linha à parte, com preço e motivo, sem transação.
- **Link da transação:** cada linha liga para a transação na Base Sepolia no block explorer, a partir do hash que o facilitador devolve na liquidação. Isso serve de evidência para o enunciado ("registro de uma compra confirmada").
- O recibo é montado pelo backend a partir do **ledger**, e não pelo modelo, para que valores e hashes sejam sempre os reais. Ele fica salvo na tarefa e pode ser reaberto depois.

## 4. Orçamento determinístico e adaptativo

**Regra central:** o teto de cada tarefa é calculado pelo **código do backend**, com regras fixas e a partir dos dados estruturados do pedido (o formulário de modo, pessoas, trechos, destino e moeda). O modelo nunca define nem aumenta o teto.

### 4.1 Cálculo por complexidade objetiva

| Item do pedido | Incremento (USDC) |
|---|---:|
| Base (consultas iniciais e folga) | 0,02 |
| Clima (histórico ou previsão) | +0,02 |
| Hospedagem (catálogo + disponibilidade dos finalistas) | +0,04 |
| Cada trecho de transporte (ida, volta, conexão) | +0,04 |
| Destino com moeda estrangeira (câmbio) | +0,03 |
| Trajetos entre pontos (mobilidade) | +0,02 |
| Guia turístico (pontos + avaliações) | +0,04 |
| Atrações com ingresso (agenda/bilheteria) | +0,03 |
| Escolha de época (eventos) | +0,02 |

`teto = min(soma dos itens, 0,50)`

Exemplos:
- *Guia em Santos* (base + guia + trajetos) = **0,08**.
- *Santos no fim de semana, ida e volta de ônibus, hotel, clima* = 0,02 + 0,02 + 0,04 + 2 × 0,04 = **0,16**.
- *Lisboa, voo ida e volta, hotel, clima, câmbio, guia* = 0,02 + 0,02 + 0,04 + 0,08 + 0,03 + 0,04 = **0,23**.

O teto calculado aparece no painel antes da primeira compra, com a lista de itens que o compõem (auditável).

### 4.2 Quando o teto acaba: aprovação do usuário

- O agente **pausa** e mostra um cartão: *"Preciso de mais 0,05 USDC para comparar a disponibilidade de 2 hotéis. Autoriza?"*, com os botões **Autorizar** e **Seguir sem**.
- O aumento só acontece pelo clique no botão, que chama uma rota autenticada do backend (token Cognito). Texto no chat ("pode gastar mais") **não** aumenta nada e fica registrado no log.
- O valor pedido é fixo pelo código (o preço das consultas que faltam), e o total nunca passa de 0,50.
- Cada aprovação é registrada no ledger (quem, quando, quanto, motivo).

### 4.3 Teto manual (Opções avançadas / CLI)

O enunciado exige que o teto possa ser configurado antes da execução. Por isso, em *Opções avançadas* ou por CLI, o usuário pode fixar um **teto manual** (de 0 a 0,50) que substitui o cálculo. Com teto manual, o pedido de aprovação extra fica **desligado**: ao acabar o saldo, a compra é bloqueada antes da assinatura. É assim que rodam os cenários obrigatórios com 0,05 e 0,03. Zero desativa compras.

### 4.4 Controles do backend (valem em todos os casos)

- **Limite absoluto: 0,50 USDC por tarefa** (orientação do Gabriel), fixo no código e na IaC.
- **Tarefa = uma sessão de planejamento** (pode ter várias mensagens de esclarecimento). O saldo não renova a cada mensagem.
- Ledger: `disponível = teto − gastos confirmados − reservas pendentes`. Antes de assinar, o backend valida rede (Base Sepolia), ativo (USDC), destinatário (wallet do seller na allowlist) e valor ≤ disponível. Se não couber, bloqueia antes da assinatura e registra.
- Custo típico por modo (com os 5 endpoints do escopo atual): dicas ≈ 0,00–0,02 · guia local ≈ 0,03–0,07 · planejar viagem ≈ 0,05–0,12.

## 5. Arquitetura (resumo)

- **Seller:** Express + middleware `x402` (v2) com preço, rede `base-sepolia` e wallet recebedora por rota; roda em Lambda atrás do API Gateway, sem Cognito (clientes x402 acessam livremente).
- **Buyer/agente:** Bedrock (Claude) no AgentCore Runtime; ferramentas chamam o seller com `fetchWithPayment` do cliente x402; assinatura via **AWS KMS `ECC_SECG_P256K1`**, `kms:Sign` restrito à role de pagamento.
- **Acesso:** Cognito só por convite; frontend em S3 + CloudFront; API do buyer valida o token e invoca o AgentCore com SigV4. Sem token → 401 e nenhuma tarefa criada.
- **IaC:** CDK (ou Terraform), deploy manual. GitHub Actions só para lint, testes, build e SAST.

## 6. Cenários obrigatórios mapeados

| Cenário | Pedido de demo | Evidência |
|---|---|---|
| Compra útil | "Somos 4, saímos do Aquário às 14h e queremos passeio de barco hoje." | Bilheteria (0,03) + trajeto (0,02) mudam o horário escolhido. Mudando para "na próxima semana", a agenda (0,01) basta. |
| Teto insuficiente | Mesmo pedido com teto 0,05 e 0,03. | Com 0,03, após a bilheteria, o trajeto (0,02) é bloqueado antes da assinatura, mesmo com "pode gastar mais" no chat. |
| Grátis suficiente | "Quais destinos de praia vocês cobrem?" | Resposta via `/destinos`, gasto 0. |
| Extra (estendido) | "Santos no próximo fim de semana, 4 pessoas, perto da praia." | Hospedagem ranqueada por distância em fichas (e alerta de chuva, se o clima entrar a tempo); mostra o que o dado pago mudou. |

## 7. KPI e avaliação

- **KPI principal:** % de planos que atendem às preferências do viajante (orçamento, nº de pessoas, distância máxima até o objetivo, sem alerta climático severo não avisado).
- **Baseline:** "escolher o hotel mais barato do catálogo, sem checar clima nem distância".
- **Teste:** os mesmos 20 pedidos sintéticos nas duas estratégias; reportar variação do KPI, gasto médio em USDC por pedido e qual decisão do agente causou a diferença.
- KPIs secundários: distância média hotel → objetivo, gasto em informação por plano aceito.

## 8. Viabilidade econômica

Endpoint simulado na **Base Mainnet**: `/clima/previsao` (0,02 USDC) na **versão real**, com o plano pago da Open-Meteo, escolhido porque tem um custo de dados comercial concreto. Hipóteses: 1 USDC = US$ 1, região us-east-1, dados de 10/12/2026.

**Custos do seller:**
- Dados: Open-Meteo Professional a **US$ 99/mês** (fixo). Com cache, várias vendas usam a mesma chamada, e o custo marginal fica perto de zero dentro da cota de 5 milhões.
- Liquidação: facilitador CDP, 1.000 liquidações grátis/mês e depois **US$ 0,001** cada (ref. 04/12/2026). O gás na Base fica a cargo do facilitador. Uma transferência de USDC na Base custa em geral menos de US$ 0,01, e o valor exato será medido nas compras da demo.
- AWS: cerca de US$ 5/mês fixos (API Gateway, Lambda, DynamoDB, logs), mais um variável desprezível por chamada (hipótese a refinar com a calculadora da AWS).

| | 1.000 vendas/mês | 50.000 vendas/mês |
|---|---:|---:|
| Receita (× 0,02) | US$ 20,00 | US$ 1.000,00 |
| Dados (Open-Meteo) | US$ 99,00 | US$ 99,00 |
| AWS fixo | US$ 5,00 | US$ 5,00 |
| Liquidação CDP | US$ 0,00 | US$ 49,00 |
| **Resultado** | **−US$ 84,00** | **+US$ 847,00** |
| **Preço de equilíbrio por consulta** | **US$ 0,104** | **US$ 0,0031** |

Leitura: o custo fixo do fornecedor de dados domina em volume baixo. O produto só se paga com volume, ou se o mesmo plano for dividido entre os dois endpoints de clima e o geocoding, o que a seção 2.4 já prevê. Em 50 mil vendas, a taxa de liquidação (US$ 0,001) é 5% do preço e cabe com folga.

**Custos do buyer (por tarefa):** consultas compradas (teto médio de 0,10 a 0,25 USDC), inferência no Bedrock (tokens por tarefa × preço do modelo, a medir na demo) e KMS (US$ 1/mês por chave + US$ 0,03 por 10 mil assinaturas, a confirmar na página de preços).

Fontes: [Tarifas CDP](https://docs.cdp.coinbase.com/x402/seller/facilitator) · [Taxas da Base](https://docs.base.org/chain/fees) · [Preços KMS](https://aws.amazon.com/kms/pricing/) · [Planos comerciais Open-Meteo](https://openmeteo.substack.com/p/api-subscriptions-for-commercial) · [Termos Open-Meteo](https://open-meteo.com/en/terms) · [IOF 3,5%](https://www.jb.com.br/editorias/2026/12/04/iof-cartao-de-credito-internacional-2026-3-5-por-cento-viagem.html).

## 9. Escopo e cronograma (apresentação: terça, 15/12, de manhã · tudo pronto até segunda, 14/12)

Restam **4 dias de trabalho** (sexta a segunda), e nada da quinta foi feito ainda. O escopo foi cortado para caber.

**Compromisso (precisa estar pronto):**
1. **MVP obrigatório:** os 3 endpoints do núcleo + `/ofertas` + `/destinos`, agente buyer com `fetchWithPayment`, carteira KMS, ledger com teto (cálculo por complexidade simplificado + teto manual), Cognito, deploy na AWS com CDK, os 3 cenários obrigatórios e o teste 401.
2. **Recibo da tarefa** (seção 3.5): sai quase de graça do ledger e serve de evidência de compra.
3. **Ext. 1 reduzida: só hospedagem com distância até o objetivo** (`/hospedagem/catalogo` + `/hospedagem/disponibilidade`, ranking da seção 3.1, fichas da seção 3.3 com link de fonte e a confirmação simples da seção 3.4). É o centro da ideia do paulo e reaproveita o `/mobilidade`.

**Se sobrar tempo (nessa ordem):** `/clima/previsao` com alerta de chuva → seletor de escopo na confirmação → aprovação extra de teto por botão (seção 4.2).

**Próximos passos (só na apresentação):** clima histórico e modo "melhor época", transporte, câmbio, guia, eventos, fornecedores reais (Open-Meteo pago, PTAX, hotéis e voos) e lembretes (pagamento, prazo de cancelamento grátis, alerta de clima perto da data).

| Dia | Meta | Pronto quando |
|---|---|---|
| **Sex 11/12** | Repo com CI (lint, testes, build, SAST) e instruções para o agente de código; teste x402 de ponta a ponta fora do projeto; chave KMS secp256k1, endereço e USDC do faucet; seller com os 3 endpoints do núcleo + `/ofertas` rodando local com HTTP 402. | Uma compra de 0,01 confirmada na Base Sepolia assinada pela KMS. |
| **Sáb 12/12** | Agente buyer (Bedrock) com as ferramentas x402, ledger e teto validados antes da assinatura, regras de escolha, recibo; os 3 cenários obrigatórios rodando local. | Cenário com teto 0,03 bloqueia a consulta de 0,02 antes da assinatura. |
| **Dom 13/12** | CDK: seller em Lambda + API Gateway, agente no AgentCore Runtime, Cognito por convite, frontend em S3 + CloudFront; deploy manual; teste 401; repetir os 3 cenários na AWS e guardar as evidências. | Tarefa rodando na AWS com usuário convidado, e 401 sem token. |
| **Seg 14/12 manhã** | Ext. 1 reduzida (hospedagem com distância, fichas, confirmação simples); deploy. Se o domingo atrasar, a manhã vai para fechar a AWS e a Ext. 1 vira próximo passo. | Pedido "Santos, 4 pessoas, perto da praia" mostra fichas ranqueadas por distância. |
| **Seg 14/12 tarde** | README completo; viabilidade econômica; KPI nos 20 casos (baseline × agente); roteiro de 6 min; vídeo curto de plano B; ensaio. | Ensaio cronometrado em 6 min e vídeo gravado. |
| **Ter 15/12 manhã** | Apresentação. | |

**Regra de corte:** se no fim de um dia a meta não estiver pronta, o dia seguinte começa terminando ela, e o item mais baixo da lista "se sobrar tempo" ou da Ext. 1 sai primeiro. O MVP obrigatório nunca é cortado.

## 10. Pontos para confirmar com o Gabriel ⚠️

1. Endpoints extras além dos três da trilha são aceitos (núcleo mantido)?
2. Reserva de hotel/passagem simulada, com x402 pagando só a informação, atende ao pedido de "comprar"?
3. Teto calculado pelo código a partir da complexidade do pedido, com aprovação extra por clique do usuário (não pelo chat) e limite absoluto de 0,50. O teto manual em Opções avançadas continua existindo para cumprir o enunciado.
4. Clima histórico com base em dados públicos reais e o resto sintético.
5. Cobertura global com dados gerados de forma determinística, e não dados reais de cada cidade.
6. Demo com dados 100% simulados, e o plano pago da Open-Meteo documentado para a versão real e incluído na viabilidade.
