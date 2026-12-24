# Publicação do segundo valor em produção — pacote para revisão

**Complemento de 19/12/2026:** consultar a [preparação da reconciliação e novo ensaio](RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md). O banco comercial foi novamente inspecionado somente em leitura e o novo ensaio no clone passou; a publicação comercial continua pendente. Os números e evidências abaixo permanecem como retrato histórico de 10/12/2026.

**Estado em 10/12/2026:** preparação e ensaio concluídos; nenhuma publicação ou gravação no banco comercial. O responsável aprovou manter ocultos os 13 produtos sem correspondência única no CSV. A promoção ainda depende da configuração efetiva da Vercel e de janela autorizada. A validação visual aceita pelo responsável ocorreu em uma cópia local descartável; a Preview Vercel de homologação continua em manutenção.

## Evidência real coletada

| Item | Resultado |
|---|---:|
| `origin/main` remoto | `ce9f6e8e271157b4e337a897915502cdb1f3626f` |
| `origin/homologacao_teste` remoto | `59e61492dc982feb2f1aecee888a0fcfdc19bdd3` |
| Loja comercial | `continental-prototipo`, ID `536bfa58-0531-49e8-9209-3a046281e516` |
| Produtos / variantes / pedidos | 522 / 528 / 24 |
| CSV analisado | 578 linhas; SHA-256 `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448` |
| Candidatos com vínculo único | 509: 457 pares e 52 preços únicos |
| Produtos a ocultar por falta do segundo valor | 52 |
| Produtos ativos sem correspondência única no CSV | 13, sujeitos a revisão/ocultação específica |
| Linhas CSV excluídas | 8 serviços, 4 IDs em revisão, 57 ausentes do catálogo |
| PIX / cartão / boleto na configuração efetiva do banco | `false` / `false` / `false` |

A [prévia completa por produto](../../artifacts/production-release/second-value-preview-2026-12-10.json) contém identificação, preço anterior/proposto e exclusões. Ela fica em `artifacts/`, ignorado pelo Git, por incluir preços comerciais. Foi gerada por `npm run preview:segundo-valor:producao`, que fixa a conexão comercial e executa transação `REPEATABLE READ READ ONLY`. A [evidência resumida](../../trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-PRODUCAO-PRONTIDAO-2026-12-10.json) registra os gates. Não interpretar as contagens como estado futuro imutável: repetir a prévia antes da janela.

Os 13 produtos sem correspondência incluem oito serviços, três cadastros de teste alheios ao CSV, `V-LEATHER 50ML` com identidade SMB ambígua e `Aspirador de Pó` sem vínculo inequívoco. O responsável aprovou ocultá-los com `publicationHoldReason = 'UNMATCHED_SMB_CSV_REVIEW'` durante a manutenção, registrando IDs/valores anteriores e auditoria individual. Eles só voltam após revisão do vínculo; a regra automática de reexibição com novo segundo valor vale para os 52 produtos associados ao CSV.

## Divergência de migrations e ensaio

O banco comercial registra como última migration concluída `20261003000000_complete_runtime_schema` e uma tentativa antiga de `20261004000000_commerce_contracts_expansion` iniciada em 30/11/2026, sem conclusão. Há **18 migrations do repositório ainda pendentes**. A produção possui 18 colunas que a migration antiga tenta adicionar; os tipos, nulidade e defaults dessas colunas foram comparados aos da homologação, sem diferenças. `Cart.lojaID` está nulo em três carrinhos e `CartItem.lojaID` em um item.

O ensaio `npm run test:segundo-valor:backup-producao` leu a produção somente para backup criptografado no perfil privado, restaurou em PostgreSQL 18 descartável, reconciliou no clone oito migrations que encontravam colunas já existentes, completou a cadeia de migrations e passou por sete casos de smoke HTTP da aplicação. Preços, estoques e pedidos foram preservados até esse ponto. Depois, **somente no clone**, o importador aplicou 509 preços e o bloqueio local auditou 13 itens sem vínculo; a conferência final encontrou 52 bloqueios por falta do segundo valor, 13 bloqueios de revisão e nenhum efeito em estoque, reservas, versões de inventário ou pedidos. Evidência privada: `LOCALAPPDATA/logic-audit-backups/5ecbe7267e913fdf8a43dfb7aaa0b987`; hash do dump `0a16742c0b30c3ffdabae0e7c0e57e0e19d795e570801ccd81f909b57ff861c0`.

O ensaio **não** executou `migrate resolve` nem SQL de reconciliação na produção. O procedimento de clone está em [rehearse-second-value-production-backup.mjs](../../scripts/rehearse-second-value-production-backup.mjs). O SQL histórico versionado não foi alterado. A futura operação comercial deverá usar o mesmo conjunto exato de oito reconciliações, com verificação de schema anterior, transações e `migrate resolve` apenas depois do SQL correspondente concluir, auditando também o preenchimento de `Cart`/`CartItem`. Qualquer diferença do retrato acima invalida o ensaio e exige nova análise.

| Migration reconciliada no clone | Ajuste aplicado antes de marcá-la como concluída |
|---|---|
| `20261004000000_commerce_contracts_expansion` | Preservar 18 das 21 colunas já existentes; criar tipos, tabelas, índices e constraints faltantes. A tentativa antiga é marcada como revertida apenas no clone antes do SQL. |
| `20261005000000_purchase_tenant_scope` | Preservar `Cart.lojaID` e `CartItem.lojaID`; executar o backfill e os vínculos, preenchendo os 3 carrinhos e 1 item nulos. |
| `20261005020000_order_command_receipts` | Preservar duas colunas de recibo existentes e criar as constraints ausentes. |
| `20261005030000_catalog_revision` | Preservar `Product.catalogVersion` e aplicar sua constraint. |
| `20261005050000_loyalty_lot_accounting` | Preservar colunas já existentes de fidelidade; criar as estruturas e checks faltantes em transação. |
| `20261005070000_freight_authority` | Preservar colunas de frete existentes; criar tabela, gatilhos e revisões faltantes. |
| `20261005080000_payment_plan_authority` | Preservar as flags e colunas financeiras existentes, sem ativar métodos; criar os checks e gatilho faltantes. |
| `20261005090000_checkout_intent_authority` | Preservar as três colunas já existentes; criar protocolo, índices e gatilhos de checkout em transação. |

## Sequência de publicação proposta

1. **Revisão de escopo:** aprovar o diff completo entre `origin/main` e `segundo_valor_smb` (nome anterior: `bloqueio_publicacao_smb`), que inclui carrossel e frete além do segundo valor. Confirmar revisão remota de `main`, banco e CSV. Não incorporar automaticamente o estado da homologação ao banco comercial.
2. **Configuração real:** obter inventário efetivo da Vercel Production e dos executores externos, incluindo banco, `APP_MAINTENANCE_MODE`, `CHECKOUT_PAUSED`, gateway Asaas, flags de pagamentos, webhooks, importação e workers. `node scripts/check-production-environment.mjs` verifica apenas arquivos locais; a saída local indica SANDBOX e pagamentos remotos desligados, sem provar a configuração implantada.
3. **Janela e backup:** pôr a loja comercial em manutenção, pausar aquisição de catálogo e novos checkouts, drenar trabalhos antigos e capturar backup fresco em leitura, com restauração demonstrada. Preservar filas, pedidos, pontos e estoque. Não enviar o dump ou credenciais ao repositório.
4. **Schema:** revalidar as colunas/constraints existentes e o registro de migration interrompida. Aplicar as oito reconciliações auditadas no clone e então na janela autorizada da produção, resolvendo cada migration somente após seu SQL concluir. Executar as demais migrations com `prisma migrate deploy`. Conferir schema final, 522 produtos, 528 variantes, 24 pedidos e fingerprints de preço/estoque/pedido anteriores à carga. Se qualquer gate falhar, manter a manutenção e parar.
5. **Código:** promover o commit candidato por revisão de PR para `main` e implantar com importador/novo worker ainda desativados. Código novo não deve atender tráfego antes do schema. Validar rotas, catálogo, Admin e logs na implantação com a loja ainda em manutenção ou em canário restrito.
6. **Dados:** gerar uma prévia nova do CSV no banco já migrado; os números precisam ser reconciliados com este documento. O comando [apply-second-value-production.mjs](../../scripts/apply-second-value-production.mjs) exige a prévia com menos de duas horas, backup restaurado com menos de duas horas, Admin explícito, commit implantado exato e evidência de manutenção recente. Ele valida o plano assinado, oculta os 13 itens sem correspondência após aprovação da lista e aplica os 509 produtos em lotes de até 50. Ao final exige 457 pares, 52 bloqueios por segundo valor ausente, 13 bloqueios de revisão e preservação de estoque/pedidos. Esse comando foi **preparado, mas não executado na produção**. Não copiar estoque ou vendas da homologação.
7. **Pagamentos:** os três métodos estão desligados no banco comercial. Confirmar credenciais e alvo **PRODUCTION** do Asaas, allowlist da loja, webhook, execução financeira e capacidade real antes de ligar cada método. Fazer canário supervisionado sem cobrança inadvertida. A validação local simulada não demonstra liquidação real.
8. **Abertura:** revalidar vitrine, busca, detalhe, carrinho, frete e proposta de compra com produtos duplos e ocultos; só então retirar manutenção e `CHECKOUT_PAUSED` conforme a decisão comercial. Ativar consumidor dedicado de catálogo somente depois da transição de leases/filas prevista em P6. Observar ao menos um ciclo completo e retries.

**Parada/reversão:** se preço, visibilidade ou cobrança divergir, manter ou recolocar manutenção, pausar importador/worker e preservar pedidos existentes. Não fazer rollback de código antigo que ignore `priceAuthority` com CSV já aplicado. Corrigir preços com novo plano compensatório e versões atuais; não reverter estoque nem pedidos aceitos. Restaurar backup comercial só mediante plano separado que trate pedidos e eventos posteriores à captura.

O comando de dados aceita quatro parâmetros `--report=<arquivo>`, `--backup-id=<id>`, `--actor-id=<Admin UUID>` e `--maintenance-evidence=<arquivo>`. A evidência de manutenção deve registrar `capturedAt`, `productionDeploymentId`, `approvedCommit`, `productionDeploymentCommit`, `appMaintenanceMode: true`, `checkoutPaused: true` e `oldWritersPaused: true`; esses campos só podem ser preenchidos depois da conferência efetiva na Vercel e nos executores. O valor de `APP_MAINTENANCE_MODE=false` usado internamente pelo CLI vale apenas para seu processo local; a aplicação publicada permanece em manutenção durante a carga. Sem todos esses parâmetros e gates, o comando falha antes de conectar ao banco.

## Decisões para o aceite da publicação

- **Aprovado pelo responsável em 10/12/2026:** ocultação temporária dos 13 produtos sem correspondência, além dos 52 sem segundo valor.
- Confirmar quais métodos PIX, cartão e boleto devem ser ativados na produção e fornecer evidência da configuração efetiva do gateway, sem compartilhar chaves em texto.
- Aprovar a janela e o commit exato após a revisão do pacote. Até lá, `main` e o banco comercial permanecem somente leitura.
