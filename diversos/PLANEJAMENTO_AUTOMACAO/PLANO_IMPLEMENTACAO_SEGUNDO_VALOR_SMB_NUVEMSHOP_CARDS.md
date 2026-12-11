 # Plano de implementação — segundo valor SMB, Nuvemshop e cards

**Data:** 08/12/2026. **Estado em 10/12/2026:** implementação local, migrations e primeira carga CSV concluídas na homologação. Preview Vercel permanece em manutenção; validação integrada e liberação ainda pendentes. A preparação de produção, com leitura do banco comercial e restauração/migrations em clone, está em [roteiro de publicação](./ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md). Nenhuma gravação foi feita em produção. Evidência da carga de homologação: `trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-P7-CARGA-HOMOLOGACAO-2026-12-10.json`.

Este plano concretiza a [spec revisada](./SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md). A análise original de 08/12/2026 usou código, documentos e o CSV sem consulta ao banco comercial. As atividades posteriores estão registradas nas evidências de homologação e no roteiro de produção acima; este documento preserva o contrato e as dependências da implementação.

## 1. Fontes e limites da análise

| Fonte | Referência utilizada |
|---|---|
| Código local | `feat/hero-carrossel-paineis`, `c819fe93aed3b495d01b672d1407e18097034dee` |
| Referência local de origem | `origin/main`, `ce9f6e8e271157b4e337a897915502cdb1f3626f`; somente leitura |
| CSV fornecido | [produtos.csv](../../material/dados/CSV/segundo_valor/08.12.2026/produtos.csv) |
| SHA-256 do CSV | `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448` |
| Histórico de vínculos | [Workflow de continuidade SMB](../PLANEJAMENTO_GERAL/INTEGRACAO_SMB/WORKFLOW_CONTINUIDADE_SMB_NUVEMSHOP_2026-10-30.md), consultado também em `origin/main` |
| Operação existente | `infra/cloudrun/README.md`, `scripts/cloudrun-consumer.mjs`, `/api/cron/payments`, serviços de outbox e durable work |
| Next.js instalado | `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`; reler guias pertinentes antes de implementar |

O workflow registra aplicação de **517 vínculos de variantes em 23/10**, posterior ao diagnóstico de 22/10 que ainda mostrava zero vínculos persistidos. Ambos são históricos. Não usar qualquer dessas contagens para concluir o estado atual do banco. O CSV tem mais linhas que o catálogo local descrito na spec original; contar linhas não demonstra correspondência ou elegibilidade para importação.

## 2. Resultado da leitura do CSV real

A inspeção foi executada em memória com o parser CSV da biblioteca padrão do Python em modo estrito e valores `Decimal`, sem persistir script ou alterar o arquivo.

| Verificação | Resultado |
|---|---:|
| Tamanho | 133.389 bytes |
| Codificação | UTF-8 válido, sem BOM, sem caractere de substituição U+FFFD |
| Separador / cabeçalho | `;` / 39 colunas |
| Registros de dados | 578; todos com 39 campos |
| Serviços (`SV` e `controle_estoque = -1`) | 8 |
| Registros não classificados como serviço | 570 |
| Dois preços válidos, condição 2 maior que condição 1 | 512 |
| Preço único entre os não serviços (`preco_venda_2 = 0`) | 58 |
| Pares iguais positivos / invertidos / principal não positivo | 0 / 0 / 0 |
| Valores monetários nas duas colunas fora de `dígitos.duas_casas` | 0 |
| IDs SMB distintos e preenchidos | 578 |
| Códigos de barras vazios | 0 |
| Grupo de código de barras repetido | 1 grupo, envolvendo 2 IDs SMB |
| Códigos internos vazios | 31 |
| Códigos internos preenchidos diferentes do código de barras | 3 |
| Códigos de barras com zero inicial | 76 |
| Código de barras com espaço externo | 1 |
| `grade_pai` preenchido | 0; não comprova ausência de variantes no banco/API |
| Descrições Nuvemshop com HTML | 3 |
| Maior campo | 2.706 caracteres / 2.733 bytes UTF-8 |
| Campos com quebra de linha interna | 0; o parser futuro ainda deve suportá-los |
| `preco_nuvemshop` positivo | 93: 76 iguais à condição 1 e 17 diferentes |
| `preco_nuvemshop = 0.01` | 16 dos 17 diferentes |
| `preco_promocional_nuvemshop` diferente de zero | 0 |

### Casos reais que determinam o plano

- **Identidade ambígua:** EAN `7898511027189`, IDs SMB `15101451` e `15101467`, ambos `V-LEATHER 50ML`, condição 1 `124.99`, condição 2 `0.00`. Mesmo nome/preço não autoriza consolidar os dois cadastros. Ambos ficam fora da seleção automática inicial até revisão da identidade e do vínculo local.
- **Proveniência a conferir:** `21552324` — `ASPIRADOR TESTE`; `21592055` — `Sahampoo Automotivo (Teste)`, código interno `SMP-SHAMP-5L-TST`. Colocar esses IDs na lista explícita de revisão da primeira carga; o texto do nome é um indício, não uma regra global para excluir produtos futuros. Homologação e produção não podem compartilhar uma aprovação automática desses itens.
- **Normalização sem perda:** ID `15821960`, código ` 00000001321`, preços `15.99 / 18.99`: retirar apenas espaços externos, preservando os zeros. Nunca converter códigos para número nem preencher/remover dígitos para forçar correspondência.
- **Nome não identifica produto:** dois IDs distintos possuem a descrição `CERA BLEND BLACK WAX PASTA 100ML` com EANs diferentes. Match por nome será apenas sugestão de revisão.
- **Preços de integração são outro dado:** ID `15038955` tem condição 1 `66.99`, condição 2 `73.99` e preço Nuvemshop exportado `65.99`. ID `21255702` tem `89.99 / 97.99` e preço Nuvemshop exportado `0.01`. Nenhuma dessas colunas de integração substitui as duas condições comerciais na carga CSV. Sua presença não prova o valor atualmente retornado pela API.
- **Preço baixo também aparece na coluna comercial:** o menor `preco_venda` não serviço é `0.75`; sua legitimidade comercial ainda depende da conferência da origem. Não criar um piso arbitrário de preço para resolver o problema dos `0.01`; a validação depende da origem e do contrato, e o mínimo do gateway continua sendo aplicado ao total pelo serviço financeiro.

Na seleção conservadora inicial, retirar 8 serviços, 2 linhas com identidade ambígua e 2 linhas de teste sob revisão deixa **até 566 linhas candidatas** (512 duplas e 54 únicas). Esse é um teto anterior ao confronto com o banco: não equivale a 566 produtos existentes, atualizados ou vendáveis.

## 3. Decisões de execução e dependências

### 3.1. Decisões técnicas propostas neste plano

1. Autoridade única para o par: `LEGACY_UNCLASSIFIED`, `NUVEMSHOP_SINGLE`, `ERP_SHEET`, `MANUAL`. Importação aceita ou edição manual muda a autoridade na mesma transação que o preço. CSV de preço único também fica `ERP_SHEET`.
2. Produtos existentes entram na expansão de schema como `LEGACY_UNCLASSIFIED`, mantendo seus valores. Não inferir origem por `pixPrice` nulo ou por semelhança com o preço remoto. Nova importação conferida pode assumir autoridade desses produtos; passagem para `NUVEMSHOP_SINGLE` exige classificação explícita.
3. Uma única política de aplicação de preço para Admin, CSV e ingestão; valores em centavos/Decimal. A ingestão inteira pode continuar incrementando `catalogVersion` por outras alterações legítimas; leituras e verificações sem mudança não incrementam a versão.
4. Prévia sem gravação no banco: plano canônico assinado no servidor, com versões, escopo, opções de substituição manual, expiração e hash do arquivo. Persistir a operação somente no comando de aplicação. O hash sozinho não autoriza nada.
5. Aplicação em partes de até **50 produtos**, sequenciais, cada uma atômica e auditada. A prévia mostra a divisão. O conjunto pode ficar parcialmente concluído se uma parte seguinte conflitar; isso é informado explicitamente, nunca apresentado como sucesso integral. No teto atual seriam até 12 partes, a confirmar depois do match local.
6. O consumidor de catálogo terá aquisição restrita ao tipo de comando e à loja. A transição exclui catálogo do consumidor geral antes de habilitar o dedicado; jobs não serão duplicados.
7. A carga de preços não cria produtos/variantes, não atualiza estoque, não exporta pedidos e não publica novos agendamentos. As alterações de mecanismo necessárias à sincronização são validadas separadamente e ativadas com escopo explícito na homologação.

### 3.2. Parâmetros iniciais a validar no ambiente isolado

| Parâmetro | Valor proposto | Justificativa / aceite |
|---|---|---|
| Arquivo CSV | até 1 MiB | Mais de 7 vezes o arquivo fornecido; limitar leitura incremental antes de materializar corpo |
| Registros / candidatos por prévia | até 5.000 registros / 1.000 produtos candidatos | Limita parsing, resultado e plano assinado; rejeitar excesso sem truncar |
| Campo decodificado | até 64 KiB em UTF-8 | Amostra máxima tem 2.733 bytes; suporta HTML sem renderizá-lo |
| Corpo JSON de aplicação | até 2 MiB | Plano assinado e dados canônicos, sem arquivo/HTML bruto; recusar antes de alocar integralmente |
| Prévia | validade de 10 minutos | Estado pode mudar; versões continuam obrigatórias sob lock |
| Parte de aplicação | até 50 produtos; `lock_timeout` 1 s; transação até 5 s | Medir concorrência e reduzir parte se necessário; não aumentar timeout para ocultar contenção |
| Limite administrativo inicial | 10 prévias/minuto e 30 aplicações/minuto por usuário/loja | Aplicar também limite de corpo; conferir comportamento em múltiplas instâncias, pois limite em memória não é global |
| Reconciliação | até 20 produtos por execução, com cursor persistente | Continuidade e rate limit demonstrados em teste; periodicidade depende da infraestrutura efetiva |

Esses limites pertencem ao contrato do serviço, não somente ao navegador. A rota deve retornar 413 para excesso de entrada, 422 para formato/dados inválidos e 409 para conflito de estado. O limite de infraestrutura e o runtime Next.js efetivo precisam aceitar esses valores antes de ativar a funcionalidade.

### 3.3. Confirmações que bloqueiam ativação, mas não a elaboração do código

| Confirmação | Evidência disponível / ação futura | O que fica bloqueado |
|---|---|---|
| Regra comercial de pagamento | Confirmado pelo responsável em 08/12/2026: boleto usa condição 1; cartão usa condição 2. PIX também usa condição 1. Parcelamento do cartão usa o plano financeiro existente sobre a condição 2 | Implementar e testar as três formas de cobrança |
| Vínculos atuais e produtos de teste | Ler catálogo local e remoto de forma identificada e somente leitura; conferir os quatro IDs CSV sob revisão | Aplicação desses produtos e cálculo de cobertura final |
| Estabilidade de `id` SMB | Uma exportação comprova unicidade, não estabilidade. Comparar segunda exportação ou documentação operacional | Vinculação automática recorrente por ID SMB |
| Preço de integração de `0.01` | Conferir os 16 registros contra API/cadastro comercial; nunca corrigir a API a partir deste plano | Ativação de criação automática `NUVEMSHOP_SINGLE` para cadastros sem preço verificado |
| Worker, flags, revisão implantada e agendamento reais | Inventário somente leitura; arquivos/README não provam execução | Migração de consumidor e cron |
| Variantes com preços diferentes | CSV tem `grade_pai` vazio, mas não comprova estado do catálogo remoto/local | Aprovação automática de produtos com grade não conferida |

O plano altera o boleto para cobrar a condição 1 quando existir um par duplo e mantém cartão na condição 2. Não altera taxas ou meios de pagamento. Dados do banco de origem permanecem somente leitura; consultas devem expor apenas configurações não secretas necessárias.

**Escopo autorizado em 08/12/2026:** implementação e testes apenas locais/isolados. Em 10/12/2026, houve autorização posterior e específica para migrations e primeira carga CSV no banco de homologação; a Nuvemshop comercial e o banco de produção continuam fora do escopo. Os cadastros de teste `21552324` e `21592055` e os dois IDs que compartilham o EAN `7898511027189` ficam fora da aplicação automática e aparecem na prévia para revisão de identidade.

**Ativação local do importador:** definir `PRICE_IMPORT_SECRET` com pelo menos 32 caracteres, `SMB_PRICE_IMPORT_ENABLED=1` no servidor e `NEXT_PUBLIC_SMB_PRICE_IMPORT_ENABLED=1` para exibir o painel. As rotas ficam desativadas por padrão. O consumidor de catálogo usa `NUVEMSHOP_CATALOG_WORKER_ENABLED=true` e `NUVEMSHOP_CATALOG_CRON_SECRET` próprio; a reconciliação usa `NUVEMSHOP_CATALOG_RECONCILE_ENABLED=true`. Ambos ficam desativados por padrão e exigem vínculo explícito da loja com `NUVEMSHOP_STORE_ID`.

**Prévia visual segura:** `npm run dev:segundo-valor:local` cria PostgreSQL descartável no Docker, aplica as migrations nesse banco, cadastra dois produtos de demonstração e executa uma cópia temporária do site em `http://127.0.0.1:3100/`. O terminal informa o login local do Admin. Encerrar o comando descarta a cópia e o container. Essa prévia ignora `.env`, `.env.local` e `.env.homologacao`, não ativa o gateway nem a integração remota e não altera o banco Neon usado pelo `npm run dev` convencional.

**Prévia do catálogo completo:** `npm run dev:segundo-valor:catalogo-local` lê apenas os campos públicos de catálogo da loja de origem fixada em `scripts/sync-main-hml-freight-settings.mjs`, em transação `REPEATABLE READ READ ONLY`, sem consultar vendas, contas ou credenciais da loja. A URL de origem é obtida de `.env` somente pelo processo de preparação e não é repassada ao servidor temporário. Produtos, variantes, marcas e categorias são copiados para PostgreSQL descartável; o CSV em `material/dados/CSV/segundo_valor/08.12.2026/produtos.csv` é então aplicado apenas nesse banco pelo importador normal, preservando suas exclusões e auditoria. Essa prévia reflete um retrato do banco de origem, não uma consulta em tempo real à API da Nuvemshop. Gateway e workers remotos seguem desativados. Encerrar o comando descarta a cópia local.

**Ensaio do alvo de homologação:** `npm run dev:segundo-valor:homologacao-local` usa o mesmo processo descartável, mas lê somente o catálogo da loja de homologação fixada em `scripts/import-jt-homologation.mjs`, com a URL não agrupada de `.env.homologacao`. O banco de homologação permanece em transação somente leitura; todos os preços do CSV são aplicados apenas à cópia descartável. Esse ensaio não substitui backup restaurável, conferência do deployment efetivo nem canário no ambiente de homologação.

**Backup e restauração ensaiados em 08/12/2026:** `npm run test:segundo-valor:backup-homologacao` lê a base fixada de homologação com sessão PostgreSQL somente leitura, grava um dump criptografado no perfil privado do operador, restaura em PostgreSQL 18 descartável e aplica a migration apenas nessa cópia. O dump Neon contém parâmetros `pg_attver`; o ensaio remove essas instruções somente do SQL restaurado, preservando o backup original. O resultado e o hash estão em `trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-P7-PRONTIDAO-2026-12-08.json`. Repetir o ensaio antes de qualquer gravação futura na homologação, pois a base pode mudar.

**Bloqueio de publicação local:** a migration `20261208220000_product_publication_hold` adiciona `Product.publicationHoldReason`, separado de `retiredAt` e do estoque. Produtos novos recebidos da Nuvemshop ficam ocultos até a primeira importação SMB válida. Para produtos existentes, a importação do CSV fixa `MISSING_SMB_SECOND_PRICE` quando `preco_venda_2=0.00`, removendo o card da vitrine e das APIs públicas, ocultando itens antigos do carrinho e impedindo novos carrinhos/checkouts. Nova importação com segundo valor positivo e identidade inequívoca remove o bloqueio na mesma transação da atualização de preços. O Admin continua vendo os produtos ocultos e a prévia indica ocultação/republicação. Os quatro IDs em revisão continuam excluídos da aplicação automática. A análise do arquivo de 08/12 está em `trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-SMB-SEM-PRECO-2-2026-12-08.csv`; a primeira carga foi concluída em 10/12/2026, com 509 produtos atualizados e 52 ocultos, conforme a evidência P7.

## 4. Sequência de implementação futura

```mermaid
flowchart TD
    P0["P0 Evidências e contrato"] --> P1["P1 Política e dados"]
    P1 --> P2["P2 Proteger escritores existentes"]
    P1 --> P3["P3 CSV e prévia"]
    P2 --> P4["P4 Aplicação e auditoria"]
    P3 --> P4
    P2 --> P5["P5 Admin, cards, carrinho e checkout"]
    P4 --> P5
    P2 --> P6["P6 Consumidor e reconciliação"]
    P4 --> P7["P7 Integração, implantação e carga"]
    P5 --> P7
    P6 --> P7
```

O diagrama indica dependências entre entregas. P7 depende da proteção de todos os escritores que poderiam sobrescrever os preços importados.

### P0 — Consolidar evidências e critérios de ativação

**Entregas futuras:** relatório por loja de produtos/variantes ativos e retirados, preços atuais, códigos, vínculos, versões, origem comprovada/desconhecida; comparação do CSV com o catálogo atual; inventário de leitores/escritores, consumidores e configuração financeira.

Consultar `origin/main`, documentação e configuração pertinente da origem em transação `REPEATABLE READ READ ONLY`. Separar a coleta de homologação; nunca copiar strings de conexão, segredos, identidades ou dados financeiros. Ler catálogo remoto somente com o leitor autenticado que já restringe loja/origem/paginação. Não usar snapshots históricos como entrada da aplicação.

Resolver explicitamente a identidade dos duplicados e o destino dos dois itens de teste; os demais candidatos podem avançar sem aguardar a inclusão desses quatro. Verificar que o CSV não está truncado e registrar o hash. Inventariar todos os scripts operacionais que escrevem `Product.price`, além das rotas usadas pelo sistema, para não deixar escritor desprotegido durante a carga.

**Saída verificável:** conjunto elegível por ID local com motivos de inclusão/exclusão; pendências comerciais identificadas; identidade do alvo e pontos de bloqueio documentados. Autorização para implementar não equivale a autorização para escrever no banco comercial.

### P1 — Contrato central de preços e expansão de dados

**Arquivos existentes:** `prisma/schema.prisma`, `prisma/migrations/`, `lib/validators/product.ts`, `services/payment/installment.service.ts` (referência de centavos), `lib/product-variants.ts` (regras a preservar).

**Novos módulos propostos:** `lib/product-pricing.ts` para contrato puro e normalização; `services/product-pricing.service.ts` para decisão/aplicação transacional. Os nomes são propostas, a alinhar com convenções do repositório na execução.

- Enum `ProductPriceAuthority`; em `Product`: `priceAuthority`, `lastPriceAppliedAt`, `lastRemotePriceCheckedAt`. Origem remota/revisão de observação pode ficar no estado de sincronização descrito em P6. Não adicionar as configurações de desconto/ordem rejeitadas pela spec.
- `PriceImport` e `PriceImportChunk`: loja, ator, identificador de operação, hash de arquivo/plano, versão da regra, expiração, estado e resumo; partes com sequência única, resultados e snapshots mínimos dos preços/versões aprovados. Usar `AuditLog` para trilha de efeitos; a unicidade da operação/parte é a garantia de replay. Nunca guardar o CSV bruto, custo de compra, fornecedor, estoque ou HTML no histórico de preço.
- Preparar vínculo ERP por loja somente se a estabilidade do ID for confirmada em P0. Antes disso, registrar ID SMB como proveniência da importação e refazer o match em cada prévia. A identidade não pode ser alterada por payload arbitrário.
- Constraints de domínio para novas escritas: autoridade válida, preço nos limites de `Decimal(10,2)` e par `pixPrice = null` ou `0 < pixPrice < price`. Auditar legado antes de validar constraints sobre todo o banco; não aplicar correção silenciosa nem bloquear a migration por desconhecer registros existentes. Manter transição explícita para produtos de preço zero em quarentena já admitidos pelo domínio.
- Definir `UNCLASSIFIED`, `UNCHANGED`, `PRICE_CHANGED`, `AUTHORITY_CHANGED`, `DIVERGENCE`, `REVIEW_REQUIRED` no resultado da política. Mudança de autoridade conta como alteração mesmo que números sejam iguais.

**Saída verificável:** migration aditiva ensaiada em clone isolado, matriz de autoridade testada, nenhum cálculo com `min/max` para inferir condição de pagamento e nenhum desconto automático de 5%.

### P2 — Proteger todos os escritores antes de expor importação

**Arquivos:** `lib/integrations/nuvemshop-product-ingestion.ts`, `nuvemshop-stock-sync.ts`, `nuvemshop-catalog-reader.ts`, `services/product.service.ts`, rotas `app/api/products/` e respectivos schemas.

1. Admin exige contexto de loja/host, `expectedCatalogVersion` para edição de preço e validação do par completo. Alterar só `price` também estabelece `MANUAL`. Salvar outros campos sem comando de preço não deve converter a origem para manual; um formulário completo precisa distinguir preço inalterado de intenção de assumir autoridade.
2. Ingestão localiza a identidade da loja/produto sem fallback de “primeira loja”, autoriza o escopo, adquire lock de produto e **relê** antes de decidir o preço. Resolver criação concorrente por identidade remota sem duplicar produto; qualquer constraint nova de vínculo deve ser precedida de auditoria de duplicados.
3. `ERP_SHEET`/`MANUAL`: preservar os dois preços; registrar observação remota e divergência deduplicada, sem produzir um alerta novo idêntico por polling. `LEGACY_UNCLASSIFIED`: preservar até classificação. CSV não substitui `MANUAL` sem a opção explícita assinada na prévia.
4. `NUVEMSHOP_SINGLE`: aplicar somente preço único válido de uma leitura canônica autorizada, respeitando versão/revisão da observação. Diante de promoção/comparação distinta sem mapeamento aprovado, preservar estado e pedir revisão; não escolher automaticamente o maior ou menor. Novos produtos sem base de preço confiável ficam fora da venda até revisão, especialmente no escopo dos valores de `0.01` identificados em P0.
5. Incluir observações de preço no leitor sem promover campos de integração CSV a fontes de preço. Preservar SKU existente; tratar `barcode` separadamente. Adotar o mesmo protocolo de ordem de leituras para todos os caminhos de preço remoto, conforme P6.
6. Preservar IDs de variantes, normalização neutra, vínculos, retiradas e reservas. Não aproveitar a tarefa de preço para criar/recriar variantes ou mudar saldo. Inspecionar eventos de remoção e reativação ao adaptar locks para não reintroduzir escritores fora do escopo de loja.

**Saída verificável:** webhook após CSV não apaga nenhum preço; Admin e importador concorrentes conflitam corretamente; nenhum caminho de preço depende de estado lido antes do lock; duas lojas não se contaminam.

### P3 — Parser, correspondência e prévia sem mutação

**Módulos propostos:** `lib/integrations/smb-price-sheet-parser.ts`, `smb-price-sheet-plan.ts` e schema de entrada/plano. Escolher parser CSV robusto, com documentação e licença verificadas, sem `split(';')`; não confundir o script usado nesta análise com implementação do importador.

**Contrato inicial da rota:** `POST /api/admin/products/import-smb-csv/preview`, corpo com bytes do CSV e seleção de encoding quando necessária; resposta privada `no-store`. O nome do arquivo não define formato ou identidade. Leitura incremental com limite antes de `text()`/`formData()` integral.

UTF-8 válido é o padrão confirmado pelo arquivo. Um arquivo não UTF-8 exige seleção/revisão explícita da codificação quando não houver identificação inequívoca; não prometer detecção perfeita entre Windows-1252 e Latin-1. Colunas são identificadas por nome, com cabeçalho obrigatório único; mudanças de layout ficam visíveis. Layout quebrado, campo obrigatório ausente ou decimal malformado bloqueia aplicação da prévia inteira; conflitos de identidade, serviço e par monetário invertido são classificados por linha e excluídos da seleção aprovada.

Match usa índices de códigos preservados como texto, dentro da loja. Verificar conflito de qualquer código dos dois lados antes de escolher prioridade. Um vínculo ERP já validado tem prioridade, mas conflito com os códigos atuais exige revisão. Sem vínculo estável, usar código de barras/código interno apenas com correspondência única; nome não autoriza escrita. Um produto aparece uma única vez no plano. A prévia distingue preço inalterado de mudança só de autoridade.

Plano assinado: `schemaVersion`, `ruleVersion`, `operationId`, loja, ator, hash do CSV, encoding, emissão/expiração, fingerprint da política comercial relevante, IDs/códigos/vínculos, valores/autoridade/`catalogVersion` anteriores, valores propostos, exclusões, aprovações explícitas de origem manual e divisão em partes. Ordenação canônica antes de assinar. Usar chave própria de assinatura de preço, sem reutilizar secret de webhook/frete e sem padrão inseguro em produção. Hash não substitui HMAC nem autorização de sessão; toda escolha que muda candidatos requer nova assinatura do servidor.

**Saída verificável:** prévia do arquivo fornecido reproduz 578/8/512/58 e os casos de revisão; nenhuma escrita de produto, operação ou auditoria durante a prévia; candidato fora da loja, plano adulterado e extrapolação de tamanho são rejeitados.

### P4 — Aplicação atômica por parte, replay e histórico

**Módulo proposto:** `services/smb-price-import.service.ts`.

**Rotas propostas:** `POST /api/admin/products/import-smb-csv/apply` para validar o plano e iniciar/processar a primeira parte; `POST /api/admin/products/import-smb-csv/[id]/continue` para a próxima; `GET /api/admin/products/import-smb-csv/[id]` e listagem de histórico. Todas escopadas por sessão/loja/host, com verificação de origem, limites e `no-store`. Browser não escolhe livremente quais valores aplicar nem reordena partes assinadas.

Estados propostos: `PENDING`, `RUNNING`, `COMPLETED`, `PARTIAL`, `CONFLICT`, `EXPIRED`, `FAILED`; a UI deriva a mensagem do estado e das partes concluídas. Resposta perdida depois do commit não reaplica o efeito. Duas operações diferentes para o mesmo arquivo podem existir, mas a mesma versão-base não pode ser sobrescrita duas vezes.

Fluxo de cada parte:

1. Revalidar assinatura, sessão, escopo, fingerprint de política e expiração. Operação/parte já concluída retorna o resultado original mesmo se a prévia expirou, após autorização; parte ainda não aplicada expirada exige nova prévia do restante.
2. Serializar a execução da parte pelo registro de operação/parte e sua chave única. Documentar ordem desse lock antes dos locks de produto, sem adquirir na ordem inversa em nenhum caminho. Não fazer operações remotas nessa transação.
3. Autorizar propriedade dos IDs antes do lock, adquirir `CommerceLocks('product', ids)` em ordem, reler todos os candidatos e revalidar versões, preços, autoridade, ciclo de vida e identidade. Revalidar unicidade de match contra o conjunto local relevante, inclusive um SKU duplicado criado depois da prévia; não confiar só no candidato congelado. Se houver escritor concorrente de identidade, usar uma garantia transacional explícita e teste de phantom/duplicação, sem bloqueio global indiscriminado de catálogo.
4. Se qualquer candidato da parte conflitar, rejeitar a parte toda. Preservar partes já confirmadas, marcar `PARTIAL/CONFLICT` e exigir prévia do restante; não restaurar automaticamente preços de partes anteriores.
5. Gravar par, autoridade, instante de aplicação, incremento pertinente de versão, auditoria de produto e confirmação da parte na mesma transação. Não alterar carrinho/pedido congelado, estoque ou variantes. Atualizar histórico inclusive quando todos os candidatos forem inalterados.
6. Repetição de uma operação com outro hash é conflito; repetição da mesma parte concluída é leitura do resultado. Nova prévia depois de edição legítima gera outra operação. Conflito de índice idempotente não pode gerar erro genérico nem duplicação de auditoria.

**Saída verificável:** atomicidade, replay, concorrência e retomada demonstrados em PostgreSQL isolado; teste com 50 produtos dentro do orçamento de tempo e checkout concorrente sem espera longa. Reduzir a parte se o orçamento não for cumprido.

### P5 — Admin, cards, carrinho e checkout

**Arquivos:** `components/admin/ProductForm.tsx`, `app/admin/products/page.tsx`, `app/admin/products/[id]/edit/page.tsx`, `components/home/HomeClient.tsx`, `components/cart/CartItem.tsx`, `CartDrawer.tsx`, `components/checkout/CheckoutForm.tsx`, `store/cart.store.ts` e DTOs afetados. Componentes novos propostos: `ProductDualPrice`, `CatalogProductCard`, painel de importação/histórico.

- Admin: enviar CSV, ver preços e origem antes/depois, acessar exclusões, confirmar plano e acompanhar partes. Desabilitar confirmação enquanto assinatura/versão estiver inválida. Edição de preço usa par completo e versão; não expor autoridade como string livre. Decisão de substituir manual deve ser visível por produto.
- Catálogo: preço único quando PIX nulo/equivalente; par válido com economia calculada em centavos. Detalhe atual do produto fica dentro de `HomeClient`; adaptar essa área, sem inventar uma rota PDP nova. Extrair cards sem regressão em variantes, buffer, contraste, teclado, mobile e modos drawer/sidebar.
- Carrinho: apresentar prévia, usando snapshot atual retornado pelo servidor; preservar a revalidação já existente e os controles de sessão/loja. Não persistir preço antigo como fonte da cobrança.
- Checkout: separar subtotal-base de mercadoria e subtotal por método. Comparar base de frete em centavos, alinhar dependências do efeito de cotação à base/identidade/endereço e preservar invalidação do aceite financeiro quando muda o método. Preço alterado depois da cotação ainda exige nova proposta/consentimento pelo backend.
- `services/checkout-plan.service.ts` e `lib/freight/authority.ts`: preservar a autoridade já implementada; ajustar apenas se os testes demonstrarem necessidade do contrato revisado. `WHATSAPP_PIX`, se habilitado, deve usar o mesmo preço PIX; não habilitar meio novo como efeito colateral.
- Plano financeiro, pontos, mínimo do gateway, parcelamento e exportação de pedidos continuam usando os snapshots do pedido/plano. Conferir que o item exportado reflete o método aceito e que pedido anterior não é recalculado pelo novo catálogo.

**Saída verificável:** cenários de preço único/duplo, frete, mudança de método, expiração, reconfirmação, pontos e parcelas passam em testes de contrato e navegador isolado. Rotas de importação seguem desativadas no ambiente até P7.

### P6 — Consumo restrito, ordenação de eventos e cobertura

**Arquivos:** `lib/integrations/nuvemshop-webhook.ts`, `nuvemshop-supervision.ts`, `nuvemshop-stock-sync.ts`, `services/payment/durable-work.service.ts`, `payment-outbox.service.ts`, `scripts/cloudrun-consumer.mjs`, rotas de cron e testes de operação. Novo serviço proposto: `services/nuvemshop-catalog-worker.service.ts`.

Adicionar claim tipado e restrito por `NUVEMSHOP_PRODUCT_INGEST` e loja/conta remota, preservando leases, tentativas, backoff e fencing. O nome `drainNuvemshopOutbox` existente não é garantia de isolamento: ele chama a outbox geral. A fila financeira deve excluir trabalho de catálogo quando a nova via for assumida; migrar backlog antigo sem apagar eventos ou rearmar pedidos/e-mails.

Planejar estado durável `CatalogSyncState` por `(lojaID, remoteProductId)`: geração solicitada/concluída, lease/fencing, última verificação/tentativa, revisão remota/hashes observados e divergência atual. O webhook assinado sinaliza nova geração de trabalho mesmo quando corpo/id/tópico se repetem; repetição pode causar leitura adicional, mas não novo efeito se o estado canônico é igual. Não usar um hash de corpo permanente para impedir futuras verificações.

Worker captura uma geração, obtém lease por produto, faz GET fora da transação e valida fencing/geração ao aplicar sob lock. Um worker cujo lease expirou não pode aplicar resposta antiga, mesmo se ainda estiver executando. Evento chegado durante o GET deixa geração pendente para nova leitura após a conclusão. Backfill e leitura manual que escrevam preço passam pelo mesmo protocolo. Revisão remota confiável, quando disponível, é proteção adicional; horário local de resposta não prova atualização remota.

A reconciliação usa cursor persistido por loja, com ordenação estável, e avança também em produto inalterado ou em falha; falhas ficam numa fila de retry. `lastRemotePriceCheckedAt` só avança em leitura válida concluída; última tentativa é registrada separadamente. Métricas separam cobertura, atraso, divergência e erro. Definir a periodicidade após conferir infraestrutura e limites reais do provedor. Produtos novos/retirados e mudança de ciclo de varredura precisam de teste de cobertura.

Transição operacional: implantar seleção restrita e protocolo comum com novo executor desabilitado; retirar catálogo da aquisição geral; esperar/reconciliar leases antigos; então habilitar consumidor dedicado no escopo homologado. Proteger rota com secret/flag do catálogo e escopo validado. Não chamar `/api/cron/payments` para testar catálogo. Alterações de estoque existentes não fazem parte da carga de preço e precisam manter suas reservas e versões intactas nos testes.

**Saída verificável:** nenhuma execução de catálogo reivindica pagamentos, exportações de pedido ou e-mails; eventos repetidos/fora de ordem convergem; partes estáveis do catálogo não impedem o cursor de alcançar o restante; perda de lease impede escrita antiga.

### P7 — Validação integrada, implantação e primeira carga

1. Ensaiar migrations, aplicação e reversão em banco isolado com os testes abaixo. Capturar evidência de versões, auditoria, replay, concorrência e limites. Não usar banco comercial nos testes automatizados.
2. Revalidar revisão, alvo de homologação, leitores/escritores ativos, catálogo atual e configuração. Fazer backup do escopo e demonstrar restauração utilizável. Atualizar prévia se qualquer base mudou; o CSV de 08/12 também deve ser reconfirmado se a carga ocorrer depois.
3. Implantar schema aditivo e código compatível com importação/executor novos desligados. Eliminar instâncias antigas que ainda possam sobrescrever preço; em implantação gradual, suspender aquisição de catálogo durante a transição e preservar fila. Não executar backfill antes dessa proteção.
4. Confirmar gates comerciais de 3.3, classificações e lista de exceções. Executar canário de poucos produtos elegíveis, incluindo preço único e duplo. Conferir banco, vitrine, carrinho, frete e proposta de cobrança com integrações de teste; não criar pedido pago na Nuvemshop comercial.
5. Aprovar prévia fresca do restante e aplicar partes sequenciais com relatório visível. Comparar `antes/depois` de preços e provar ausência de mudanças de estoque, IDs e pedidos. Itens excluídos permanecem explicitamente pendentes.
6. Exercitar webhook/reconciliação sobre os produtos importados em ambiente autorizado e comprovar preservação do par. Ativar executor dedicado conforme transição P6 e observar pelo menos um ciclo completo do catálogo, além de repetição/atraso/retry.
7. Registrar resultado final, cobertura real por produto, exclusões, revisão, arquivos/hash, lotes e divergências. Publicação em produção é etapa posterior, com escopo e autorização próprios; concluir homologação não a executa automaticamente.

**Reversão:** interromper novas aplicações e aquisição de catálogo, preservando filas e trabalhos confirmados. Reversão de preço é operação compensatória com novo preview: só reverte produto cujo par, autoridade e versão ainda correspondam ao estado resultante da aplicação original. Produto modificado posteriormente vai para revisão. Gerar nova versão/auditoria; não diminuir `catalogVersion`, não recalcular pedidos já aceitos e não reverter estoque. Não reimplantar código antigo que ignora autoridade com preços CSV ativos; preferir desativar a entrada e corrigir com schema aditivo mantido.

## 5. Matriz mínima de verificação

| Grupo | Casos obrigatórios | Infraestrutura a reutilizar |
|---|---|---|
| CSV real | 578 registros, 8 serviços, 512 pares, 58 únicos; 2 IDs no EAN duplicado; 2 IDs de teste sob revisão; código com espaço/zeros; HTML ignorado; 16 valores Nuvemshop `0.01` não utilizados como preço importado | Unitários novos `smb-price-sheet-*.test.ts`; fixtures pequenas sintéticas/extraídas apenas com campos necessários, sem duplicar o CSV bruto no repositório |
| CSV adverso | BOM, CRLF, linha multiline, aspas escapadas, encoding ambíguo, cabeçalho repetido, truncamento, streaming acima de limite, decimal com milhares/ambiguidade, negativo, vazio, três casas, valor máximo | Parser puro e testes de rota |
| Autoridade | `MANUAL` protegido; preço único `ERP_SHEET`; legado preservado; novo remoto sem desconto; promoção não vira PIX; mudança só de autoridade; edição somente de metadados não toma autoridade | `nuvemshop-product-ingestion.test.ts`, testes do domínio de preços |
| Banco e identidade | Prévia antiga, dois Admins, webhook durante aplicação, SKU duplicado criado após preview, duas linhas para um produto, duas lojas, replay com outro hash, crash/resposta perdida, auditoria e preços atômicos | Integrações isoladas novas; padrões de `nuvemshop-binding.test.ts`, `inventory-admin-integrity.test.ts` |
| Operação | Parte 2 falha após parte 1; expiração do restante; retomada de parte concluída; sem alteração ainda produz histórico; checkout concorrente durante lote | PostgreSQL isolado e testes de API |
| Webhooks/fila | Corpos repetidos, evento durante GET, worker antigo após expiração de lease, legado de outbox, separação de command types, rate limit e cursor completo | `nuvemshop-webhook.test.ts`, `nuvemshop-supervision.test.ts`, `tests/scripts/cloudrun-consumer.test.mjs` |
| Comércio | PIX e boleto `89.99` / cartão `97.99`, base do frete `97.99`, pontos e mínimo gateway, cartão parcelado, mudança de método/preço após cotação e proposta, pedido anterior preservado, variante heterogênea bloqueada | `freight-authority.test.ts`, `checkout-intent-authority.test.ts`, `payment-plan-authority.test.ts` |
| Interface | Card único/duplo, centavo `10.00/10.01`, grade, buffer, detalhe do produto, drawer/sidebar, Admin mobile, teclado, conflito e progresso parcial claros | Testes de navegador isolados de catálogo, carrinho e checkout existentes |
| Migration e reversão | Dados legados fora da constraint, default de origem sem apagar preços, deploy com escritor antigo desligado, compensação após edição posterior | `test:migrations:isolated`, fixture de legado, ensaio de restauração |

Gates previstos, executados apenas na implementação: `npx tsc --noEmit`; `npm run test:unit`; integrações pertinentes por `npm run test:integration:isolated -- ...`; `npm run test:operations`; `npm run test:migrations:isolated`; `npm run build:isolated`; testes de navegador isolados afetados. Conferir argumentos suportados pelos scripts antes de invocá-los. Gate amplo adicional somente se uma falha ou o escopo da mudança justificar. Nenhum desses comandos foi executado nesta tarefa de planejamento.

## 6. Pacotes de entrega e conclusão

| Pacote proposto | Conteúdo | Condição para prosseguir |
|---|---|---|
| A | P0 + contrato/expansão P1 | Evidências e modelo revisados; migration ensaiada isoladamente |
| B | P2 | Todos os escritores de preço protegidos e escopados |
| C | P3 + P4 | Prévia fiel ao CSV, aplicação/replay/concorrência comprovados; entrada ainda desligada |
| D | P5 | Fluxo financeiro e visual consistente, sem regressão de variantes/frete |
| E | P6 | Consumo isolado e cobertura demonstrados; transição preparada |
| F | P7 | Carga homologada, ciclo completo observado, divergências e reversão documentadas |

O resultado esperado da implementação será um importador recorrente que transforma as duas condições SMB em preços cobrados corretamente, preserva sua origem diante de webhooks e oferece histórico/revisão de conflitos. O aceite depende da correspondência atual com o banco e da política comercial confirmada; as 512 linhas de preço duplo do CSV não são promessa de 512 alterações no catálogo.

**Próxima ação em 10/12/2026:** revisar o pacote de publicação de produção, confirmar os 13 produtos sem vínculo e a configuração efetiva de pagamentos/execução. A publicação comercial exige janela e aceite do commit exato; o ensaio em clone não autoriza aplicar migrations ou CSV no banco comercial.
