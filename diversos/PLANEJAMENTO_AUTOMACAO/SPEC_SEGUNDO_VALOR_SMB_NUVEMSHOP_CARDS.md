# Especificação revisada: segundo valor SMB Store, preços no catálogo e cards

> Revisão técnica: 08/12/2026. Documento de requisitos; nenhuma implementação é autorizada por este texto.
>
> Código examinado: `feat/hero-carrossel-paineis` em `c819fe93aed3b495d01b672d1407e18097034dee`; referência local `origin/main` em `ce9f6e8e271157b4e337a897915502cdb1f3626f`. Antes de executar, comparar novamente as revisões e a configuração efetiva. A análise desta revisão foi somente leitura; banco de homologação e API comercial não foram reconsultados.
>
> A versão original de 01/12/2026 continua como referência histórica para os levantamentos de 01 e 03/12, não como instrução de execução. Os números 575 produtos remotos, 521 produtos locais, 520 vinculados e 518 correspondências por código são retratos históricos a reconfirmar.

## 1. Objetivo e fatos preservados

Exibir o preço de cartão e o preço de PIX quando ambos forem comprovados para o mesmo produto; cobrar o valor escolhido no checkout; continuar cotando o frete com o valor de mercadoria que o servidor usa hoje. O par da amostra documentada no SMB é `preco_venda = 89,99` (condição 1, PIX) e `preco_venda_2 = 97,99` (condição 2, cartão). Essa amostra não prova que todo produto ou toda configuração da ponte tenha a mesma semântica.

No código da branch examinada, `Product.price`, `Product.pixPrice` e `Loja.pixDiscountPct` existem. `origin/main` possui apenas `Product.price`; a comparação não autoriza copiar dados ou configurações entre bancos. O card e a página do produto mostram hoje duas linhas mesmo com `pixPrice = null`; o checkout calcula o pagamento PIX com `pixPrice`, mas a cotação de frete usa `price`. A comparação de ambos os subtotais no cliente é uma falha real quando os valores diferem.

A documentação da Nuvemshop define `promotional_price` como preço de oferta e `compare_at_price` como preço de comparação. Nenhum deles identifica, por si só, uma condição exclusiva de PIX. O manual do SMB documenta os campos próprios da integração Nuvemshop. A observação de que a ponte enviou apenas um valor nas leituras históricas deve ser revalidada antes de ativar outra via. Referências: [variantes Nuvemshop](https://tiendanube.github.io/api-documentation/resources/product-variant) e [integração SMB](https://tutoriais.smbstore.com.br/ativar-produtos-na-integracao-nuvemshop).

## 2. Contrato comercial e autoridade

1. `Product.price` é a condição 2, preço-base cobrado em `CREDIT_CARD`; `Product.pixPrice`, se válido e menor que `price`, é a condição 1 cobrada em `PIX`, `BOLETO` e nos métodos PIX que o backend efetivamente habilitar. O financiamento/parcelamento do cartão continua sendo calculado pelo plano financeiro existente sobre a condição 2. Esta regra comercial foi confirmada pelo responsável em 08/12/2026: “Boleto usa condição 1; cartão usa condição 2”.
2. CSV SMB revisado e edição manual são autoridades **do par inteiro**, inclusive quando o segundo valor é zero e `pixPrice = null`. Um valor da Nuvemshop isolado não altera nenhum componente desse par. Uma nova importação CSV atualiza outro par `ERP_SHEET`, mas não substitui automaticamente `MANUAL`: exige liberação explícita daquele produto na prévia. Edição manual pode substituir qualquer origem e permanece protegida até outra edição ou liberação explícita. Estoque, visibilidade e metadados continuam sujeitos às suas regras próprias.
3. Com par sob autoridade `ERP_SHEET` ou `MANUAL`, um valor remoto diferente gera uma divergência auditada e pendente; preserva `price` e `pixPrice` até nova importação ou edição autorizada. Isso evita publicar um par incoerente e perder a condição 2. Exemplo obrigatório: CSV `(97,99; 89,99)`, webhook remoto `89,99` ⇒ par local permanece `(97,99; 89,99)` sem alerta; webhook `92,00` ⇒ par permanece e surge alerta. CSV de preço único `(89,99; null)` também permanece protegido.
4. Dois valores distintos recebidos da Nuvemshop **não** transferem autoridade automaticamente. A correspondência entre campos remotos e condições de pagamento exige confirmação documentada para a loja e para o tipo de produto, além de um procedimento de migração explícito. Até essa confirmação, `promotional_price` e `compare_at_price` são observações para auditoria, não fontes automáticas de `pixPrice`.
5. Para produto novo sem preço local, `variant.price` positivo pode inicializar `Product.price`; `pixPrice = null`, autoridade `NUVEMSHOP_SINGLE`. Uma leitura canônica posterior pode atualizar esse preço único enquanto a autoridade continuar `NUVEMSHOP_SINGLE`, desde que a identidade esteja validada e a observação não seja mais antiga que a última aplicada. Se a API não fornecer revisão ou horário remoto confiável, serializar a reconciliação por produto e não aceitar resposta remota antiga após uma atualização mais recente. A loja não deve criar desconto de PIX a partir de `pixDiscountPct`. Desabilitar o fallback sintético na ingestão e preservar o campo legado sem aplicá-lo a preços importados. Produto com preço remoto ausente, zero ou inválido não deve ficar vendável por uma escolha de fallback.
6. Para produtos já existentes com autoridade ainda desconhecida, preservar o par atual até auditoria de proveniência e migração explícita. `LEGACY_UNCLASSIFIED` não é sinônimo de “autorizado a sobrescrever”. Mapear o estado inicial por produto em relatório, inclusive `pixPrice` já preenchido. Não limpar preço anterior por ausência de campo remoto.
7. Comparar dinheiro em centavos inteiros ou `Prisma.Decimal` com duas casas. Validar `0 < pixPrice < price` para o par duplo e limites compatíveis com `DECIMAL(10,2)`. `pixPrice = null` representa preço único comprovado; valor desconhecido ou inválido é erro/revisão, não zero automático. Rejeitar condição 2 menor que condição 1 para a política comercial acima; não usar `min/max` para ocultar inversão de colunas.

### 2.1. Estado mínimo persistido

Manter `price`, `pixPrice` e `pixDiscountPct` já migrados. Adicionar ao produto uma autoridade **do par** (`LEGACY_UNCLASSIFIED`, `NUVEMSHOP_SINGLE`, `ERP_SHEET`, `MANUAL`), data da última aplicação de preço e data da última leitura remota. Usar enum validado ou `String` com validação e restrição equivalente no banco. A ausência de `pixPrice` não altera a autoridade. Registrar no `AuditLog` alterações e divergências com origem, identificador de lote, ator, valores anterior/novo e identidade da loja. Não persistir o CSV bruto ou HTML de descrição no log.

Uma identidade estável de produto SMB (`id` do export) pode ser armazenada por loja após conferência. Verificar estabilidade desse campo na exportação e impor unicidade por loja antes de usá-lo como vínculo recorrente. Não vincular automaticamente um ID SMB a um produto apenas porque o nome coincide. `lastPriceAppliedAt` e `lastRemotePriceCheckedAt` têm significados distintos; a reconciliação deve avançar mesmo quando nada muda.

Não acrescentar `dualPriceInputOrder` ou `dualPriceFallbackEnabled` nesta fase. A spec anterior oferecia três ordens sem contrato para duas delas e habilitava desconto sintético incompatível com o objetivo de refletir valores reais. Qualquer configuração futura de mapeamento remoto precisa de regra completa, prova da semântica e testes próprios.

## 3. Via principal: CSV SMB

### 3.1. Entrada e correspondência

Aceitar a exportação SMB documentada (amostra de 39 colunas, delimitador `;`) após verificar cabeçalhos, ordem, codificação e identidade do arquivo. Parser CSV deve aceitar campos entre aspas, `""`, quebras de linha dentro de campos e BOM; detectar UTF-8 válido e Windows-1252/Latin-1 de modo inequívoco. Codificação ambígua, coluna obrigatória ausente, decimal malformado ou truncamento tornam o lote inválido. Normalizar BRL para centavos sem `parseFloat` permissivo; rejeitar valores negativos, fora do limite do banco ou com mais de duas casas. `codigo_barras` e `codigo_interno` são texto: preservar zeros à esquerda. Nunca renderizar HTML do CSV como HTML na prévia.

Definir limites explícitos de bytes, linhas, tamanho de campo, duração e número de produtos por lote antes de criar a rota. Rejeitar acima do limite **antes** de materializar o corpo integral. O servidor pode processar bytes em memória dentro desses limites; “sem gravação em disco” não dispensa controles de recurso. Aplicar proteção contra origem cruzada apropriada ao endpoint autenticado, além da sessão.

Ignorar serviços identificados por `unid = SV` ou `controle_estoque = -1`, com motivo específico. Preço principal zero/inválido é erro de linha, não `SKIPPED_SERVICE`. Nunca criar produtos pelo CSV. Só alterar produto ativo da mesma loja. Conferir SKU/EAN/código interno nos **dois** conjuntos e bloquear quando houver: EAN repetido com identidades SMB distintas, SKU local duplicado, duas linhas competindo pelo mesmo produto, dois produtos disputando uma linha, identidade persistida conflitante ou preço divergente. Valores iguais em linhas com EAN igual não comprovam identidade única. Match por descrição normalizada é sugestão de revisão, jamais aplicação automática.

Não reescrever `Product.sku` só para favorecer o importador: SKU remoto e código de barras são campos distintos na API. Auditar os vínculos existentes (`nuvemshopProductId`, `nuvemshopVariantId`, SKU e código de barras) e a lacuna de vínculos por variante antes de assumir cobertura. O relatório histórico de 22/10/2026 registrava 518 vínculos de produto, nenhum ID de variante persistido e 517 candidatos; não prova o estado atual nem preços comerciais.

### 3.2. Transformação de cada linha

Com `preco_venda > 0` e `preco_venda_2 > preco_venda`: `Product.price = preco_venda_2`, `Product.pixPrice = preco_venda`, autoridade `ERP_SHEET`.

Com `preco_venda > 0` e `preco_venda_2 = 0` ou igual a `preco_venda`: `Product.price = preco_venda`, `Product.pixPrice = null`, autoridade **`ERP_SHEET`**.

Com `preco_venda_2 < preco_venda`, negativo, inválido ou ausente sem regra comprovada para ausência: encaminhar a linha para revisão e não modificar o produto. Um valor ausente não equivale a zero. Exibir separadamente quantidades de alterados, inalterados, ignorados, ausentes, ambíguos e inválidos. A tabela de prévia deve permitir ver também os itens não aplicados.

### 3.3. Prévia, aplicação e repetição

Prévia é somente leitura e mostra para cada candidato: loja, IDs e códigos de origem/destino, `catalogVersion`, preço anterior, preço proposto, autoridade anterior/nova e motivo de exclusão. O plano contém esses dados canônicos, hash do arquivo, hash do plano, instante de criação e expiração curta. O usuário aprova o plano específico, não apenas o hash do CSV.

Na aplicação, obter loja e ator da sessão; usar a validação de tenant do host (`requirePurchaseAdmin`) e verificar associação com a loja remota. Exigir correspondência de origem da requisição. Revalidar o arquivo/plano. Adquirir `CommerceLocks('product', ids)` em ordem determinística; **reler** cada produto depois do lock e conferir loja, ciclo de vida, identidade, autoridade, `catalogVersion` e valores anteriores, inclusive autorização pontual para substituir `MANUAL`. Se qualquer candidato divergir, rejeitar o lote com novo preview, sem aplicação parcial silenciosa. Fazer atualização e `AuditLog` na mesma transação, incrementando `catalogVersion` somente quando o par ou sua autoridade mudar. Dimensionar lote/timeout para não bloquear checkout por tempo prolongado; se for necessário dividir lotes, cada parte precisa de estado, prévia, chave de repetição e resultado auditado próprios.

Chave idempotente identifica uma **aplicação aprovada de um plano em um estado-base específico**. Repetir a mesma requisição após sucesso retorna o resultado anterior sem regravar; reapresentar o mesmo CSV depois de edição concorrente exige nova prévia e nova operação. Registrar cabeçalho/resumo de cada importação, inclusive “sem mudança”; não depender exclusivamente de `AuditLog.effectKey` por produto para deduplicar o lote. Falhas e replay não podem bloquear importações futuras legítimas. Nunca usar `updatedAt` como substituto de versão de preço.

### 3.4. Implantação e ambiente

Primeira carga somente em homologação após comparação do alvo, auditoria de vínculos e backup utilizável. Anotar revisão do código, identidade do banco, loja, contagens, plano aprovado, ator e evidência de restauração. `origin/main` e seu banco são estritamente somente leitura. CLI opcional deve ser auditoria por padrão, exigir `--apply`, alvo e escopo explícitos, e ter as mesmas validações da rota. Não carregar credenciais, identidades de ambiente, vendas, saldos de pontos ou estoque de teste. Planejar reversão por lote preservando alterações posteriores; uma reversão não pode simplesmente restaurar snapshots antigos sobre produtos já modificados.

## 4. Nuvemshop, webhooks e reconciliação

Manter autenticação HMAC dos webhooks e leitura canônica remota fora da transação. Antes de usar preço remoto, verificar `storeId` configurado, `Loja.nuvemshopStoreId`, produto remoto, vínculo local e `lojaID`; falhar fechado em associação ambígua. Não selecionar loja por “primeira loja encontrada” em operações de preço. Filtrar candidatos da reconciliação por loja e ID remoto. Alterar o leitor para observar `price`, `promotional_price` e `compare_at_price`, mas não interpretar promoção/comparação como PIX sem regra de negócio validada.

Unificar todos os **escritores de preço** em uma política de autoridade. Na ingestão atual há leitura e `UPDATE` antes do lock explícito do produto. Mover a decisão de preço para depois de `CommerceLocks('product')` e de uma nova leitura do estado atual na mesma transação. Não fazer chamada à Nuvemshop enquanto o lock estiver retido. Atualizações de estoque e variantes também devem respeitar as regras de domínio e as reservas existentes; refatoração de preço não autoriza recriar variantes ou romper vínculos de carrinhos/pedidos.

Evento repetido da Nuvemshop pode conter apenas loja, tópico e produto; o hash do corpo não demonstra que o estado remoto continua igual. Desenhar coalescência e repetição que permita nova leitura do mesmo produto após outro evento, sem duplicar efeitos. Reconciliação periódica usa cursor ou data de **última verificação**, e não apenas `Product.updatedAt`, para dar cobertura a produtos que não mudaram. Definir paginação completa, limite por execução, rate limit, retries, métricas de cobertura, divergências pendentes e alerta de atraso. Uma leitura remota e uma leitura local não formam snapshot atômico; revalidar estado local sob lock antes da gravação.

O código já processa `NUVEMSHOP_PRODUCT_INGEST` por `drainPaymentOutbox` em `/api/cron/payments`; a existência dessa rota não comprova agendamento ativo no ambiente. `drainNuvemshopOutbox` hoje delega ao mesmo consumidor geral, que pode processar pedidos e e-mails. Antes de qualquer cron novo, verificar configuração real do ambiente, filas, flags, execução e supervisão. Se houver consumidor dedicado a catálogo, restringir **na consulta de claim** por tipo de comando e manter leases/fencing/retries; ele não deve disparar operações financeiras ou envio de e-mail. Não criar um segundo consumidor concorrente por inferência.

Backfill administrativo deve operar apenas na loja autenticada, com prévia, limites, progresso, auditoria e tratamento de conflito. Para produto protegido por CSV/manual, backfill somente observa preços remotos e registra divergência. Desabilitar ou controlar explicitamente ingestões e reconciliações durante classificação inicial, para que um evento antigo não apague preços recém-importados.

## 5. Vitrine, carrinho, checkout e frete

Cards e página de produto exibem `price` e `pixPrice` distintos somente se o par válido foi persistido. Com `pixPrice = null`, mostram um preço único; com valores iguais, mostram um preço único e registram dado inconsistente para correção. Comparar centavos, não `Math.abs(a - b) >= 0.01`. O rótulo “No cartão” deve deixar claro que o parcelamento final segue o plano financeiro existente; não prometer parcelas ou economia sem cálculo confirmado. Preservar seleção de variantes, buffer de estoque, acessibilidade, layout e contraste já implementados ao extrair um componente comum.

Carrinho pode mostrar prévia dos dois valores, sem fixar o total antes de escolher o método. Buscar preços atuais do servidor quando o carrinho for revalidado. Checkout mantém a verificação de preço e consentimento do backend; mudanças de `catalogVersion` invalidam propostas e exigem reconfirmação do cliente.

No `CheckoutForm`, comparar `data.merchandiseSubtotal` da cotação com a soma **base** de `item.price * quantity` em centavos. Preservar o subtotal específico de PIX apenas para pagamento, pontos e apresentação. `loadFreightAuthority` continua calculando o valor declarado e a impressão digital da cotação com `Product.price`; `prepareCheckout` continua recalculando o preço efetivo sob lock e aceitando a cotação segundo o contrato existente. Não alterar a autoridade do frete para `pixPrice` sem uma decisão específica sobre valor declarado. Testar mudança de método após cotação, mudança de preço durante checkout e expiração/reconfirmação da proposta.

O sistema guarda preço em `Product`, não em `ProductVariants`; o checkout cobra o preço do produto para qualquer variante selecionada. Portanto, aceitar automaticamente produtos com múltiplas variantes **somente se todas as variantes vendáveis tiverem o mesmo par comercial comprovado**. Caso contrário, não usar o menor preço como preço vendável do produto; encaminhar para revisão. Preço por variante exige modelagem, checkout, carrinho e frete próprios, fora deste escopo.

## 6. Admin, permissões e observabilidade

Exibir `price`, `pixPrice`, autoridade do par, última aplicação, última verificação remota e divergências no Admin. Edição manual de qualquer componente do par valida ambos, define autoridade `MANUAL` (inclusive se PIX for removido), exige `expectedCatalogVersion`, lock e releitura transacional, e registra auditoria. Não transformar visualização da origem em controle livre para o navegador declarar sua própria autoridade. A rota Admin deve usar o usuário e a loja da sessão/host; IDs no payload são apenas dados a conferir. Verificar se o rótulo comercial do boleto e o custo de parcelamento estão coerentes com o painel atual antes de publicar os dois preços.

Métricas mínimas: produtos por autoridade, produtos sem segundo valor, divergências por idade e valor, cobertura da última varredura, linhas CSV rejeitadas, lotes aplicados/repetidos/conflitantes e eventos de webhook pendentes. Logs de diagnóstico não devem conter CSV completo, HTML, segredos, dados de cliente nem credenciais. Acesso a importação e sincronização é ação administrativa sensível, com limite de frequência e trilha de ator.

## 7. Testes e critérios de aceite

### Testes obrigatórios

1. Unitários de interpretação monetária e CSV: centavo de diferença (`10,01` versus `10,00`), zero versus ausente, inversão de condições, decimal inválido, limites, UTF-8/Windows-1252, aspas/HTML e campos multiline; nenhuma linha inválida vira preço zero.
2. Unitários da autoridade: CSV com par, CSV com preço único, edição manual, webhook com preço igual/divergente, evento com dois preços e sem mapeamento aprovado; provar preservação simultânea de `price`, `pixPrice` e da autoridade. Produto legado não é sobrescrito por falta de classificação.
3. Integração em banco isolado: dois Admins, webhook concorrente, preview desatualizado, replay após sucesso/falha, isolamento de duas lojas, vínculos duplicados, auditoria atômica, mudança de `catalogVersion`, lote rejeitado sem alterações parciais e reconciliação depois de lock.
4. Operacional: consumidor dedicado jamais reivindica comandos de pagamento/pedido/e-mail; eventos repetidos ainda permitem leitura canônica nova; varredura percorre também produtos inalterados; falhas deixam trabalho recuperável e observável.
5. Fluxo realista de vitrine, carrinho, cotação, checkout PIX/cartão/boleto e proposta financeira: par `(97,99; 89,99)`, preço único, mudança de método após cotação, alteração de catálogo e produto com variantes de preços diferentes. Validar que a cotação PIX aceita base de frete `97,99` enquanto a cobrança PIX usa `89,99`.
6. Gate de código da branch: `npx tsc --noEmit`, testes unitários, integrações isoladas pertinentes, build e testes de operação. Não usar somente testes que espelhem a implementação; verificar os contratos comerciais e de concorrência acima.

### Aceite em homologação

- Revalidar no ambiente a identidade da loja e do banco, vínculo dos produtos/variantes, configuração da ponte, CSV exportado, quantidades e preços observados; registrar fonte, horário e revisão. Dados de 01–03/12 são evidência histórica, não garantia atual.
- Cada produto da amostra aprovada com condição 2 válida apresenta o par correto e cobra o método escolhido; preço único não repete valor. Ambiguidades e preços divergentes ficam explicitamente fora da aplicação e são visíveis no relatório. Cobertura é medida sobre o conjunto **elegível e conferido**, não como “100% de todos os produtos” sem verificar a fonte.
- Importação, webhook e reconciliação não alteram indevidamente pares sob autoridade CSV/manual. Prévia antiga é rejeitada. Cobertura da reconciliação e consumidor de catálogo são demonstrados com execução, não inferidos de arquivos de exemplo.
- Frete, proposta, pagamento e exportação de pedidos mantêm valores coerentes para PIX e cartão; vínculos existentes, estoques, reservas, pedidos, carrinhos e políticas financeiras permanecem íntegros. Evidência de backup e de reversão segura integra a carga inicial.

## 8. Decisões pendentes antes de ativar a carga

As seguintes lacunas exigem confirmação de negócio ou evidência efetiva, não suposição do código: (a) a exportação recorrente mantém `id` SMB estável e qual é o layout/codificação efetivo? (b) existe algum grupo de produtos em que a Nuvemshop envia dois valores com semântica comprovada de cartão/PIX? (c) qual é o estado atual de cron, worker e configuração do banco de homologação? (d) existe produto com variantes vendáveis a preços diferentes? Consultar `origin/main`, documentos e configuração efetiva somente leitura antes de pedir decisões já registradas. A carga inicial em homologação só pode usar plano, escopo, backup e auditoria específicos do ambiente.
