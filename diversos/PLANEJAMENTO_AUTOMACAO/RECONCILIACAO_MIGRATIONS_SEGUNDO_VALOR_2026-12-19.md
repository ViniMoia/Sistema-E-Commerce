# Reconciliação das migrations — preparação de 19/12/2026

Este documento complementa o [roteiro de publicação](ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md). A preparação local não autoriza publicação. Conforme o AGENTS.md, main e banco comercial permanecem somente leitura nesta sessão. Nenhum comando de aplicação comercial foi criado.

## Fontes e estado conferido

- `git fetch origin` e consulta remota em 19/12/2026: `origin/main = ce9f6e8e271157b4e337a897915502cdb1f3626f`; candidato `origin/segundo_valor_smb = 06fa804b754432c9b569a51527f3ac4a21d08b95`.
- A cópia de trabalho está em `d5ba14c`, com as alterações de preparação desta sessão. O diff até `06fa804` contém carrossel/marcas; não altera migrations nem os scripts de inspeção e ensaio. O ensaio local não certifica o frontend do candidato remoto.
- Inspeção comercial às 17:10 de 19/12/2026, horário de São Paulo, em transação `REPEATABLE READ READ ONLY`: 18 migrations pendentes; última concluída `20261003000000_complete_runtime_schema`; `20261004000000_commerce_contracts_expansion` continua interrompida, iniciada em 30/11/2026.
- Contagens: 522 produtos, 528 variantes, 24 pedidos. Três carrinhos e um item ainda possuem `lojaID` nulo. Os objetos/tipos novos pesquisados pela inspeção estão ausentes.
- `Product.pixPrice` e `Loja.heroSlides` já existem; `Product.priceAuthority` e `Product.publicationHoldReason` ainda faltam. Portanto, a ausência das quatro colunas mencionada no relato não corresponde integralmente à leitura atual. Existência parcial não comprova migration concluída nem equivalência completa de schema.
- Comparação das 18 colunas legadas de sobreposição com homologação: nenhuma diferença nos campos comparados pelo script (tipo base, nulidade e default). Isso não comprova, por si, equivalência de tamanhos, precisão, constraints, índices ou gatilhos de toda a cadeia.
- Prévia atual do CSV: 578 linhas, 509 candidatos, 457 pares, 52 bloqueios por segundo preço ausente e 13 itens ativos sem correspondência. Hash do CSV permanece `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448`. Relatório privado: `artifacts/production-release/second-value-preview-20261219171125-6d8eb0.json`.

## O que foi preparado

`npm run prepare:segundo-valor:migrations` gera um diretório novo em `artifacts/production-release/migration-plan-*`, sem ler `.env`, conectar ao banco ou executar SQL. Argumentos, inclusive `--apply`, são recusados.

O pacote contém oito SQLs de reconciliação, inventário somente leitura, verificações finais somente leitura e manifesto com revisões observadas e hashes dos arquivos. Os hashes dos SQLs históricos são fixados, normalizando apenas CRLF, para interromper a preparação se o conteúdo mudar. Nenhuma migration histórica foi editada. O ensaio e o gerador usam a mesma função de reconciliação.

As alterações preservam os comandos originais e tornam somente as adições de colunas tolerantes a existência prévia. As duas migrations sem transação própria recebem `BEGIN`/`COMMIT` e timeout de lock. **`IF NOT EXISTS` não valida a definição da coluna existente.** O SQL precisa de comparação prévia com o schema real e de revisão operacional.

Os arquivos não são um lote de execução automática. A geração mantém `productionReady=false` e `cloneValidated=false`: um manifesto offline não pode alegar que houve ensaio ou autorização. A evidência do ensaio deve ser anexada separadamente e vinculada aos hashes do pacote revisado.

## Procedimento para revisão do desenvolvedor

1. Atualizar referências, revisar candidato e conferir que as migrations históricas têm os mesmos hashes. Gerar um pacote novo e guardar seu manifesto. Não usar uma cópia antiga após alterações.
2. Repetir a inspeção comercial e a prévia em somente leitura. Restaurar backup fresco em banco isolado; comparar as definições existentes com o destino esperado, incluindo tamanhos/precisão, defaults, nulidade, constraints, índices, funções e gatilhos. Qualquer divergência invalida a repetição automática do ensaio anterior.
3. Ensaiar o procedimento no clone. Registrar falhas e objetos parciais; não prosseguir após erro. O script de ensaio contém ajustes de restauração/ownership exclusivos do Docker que não devem ser copiados para a produção.
4. Antes da janela comercial, comprovar manutenção efetiva, checkout pausado e contenção dos escritores/consumidores pertinentes, preservando eventos e pedidos em andamento. Se isso exigir redeploy da aplicação, usar uma revisão compatível com o schema antigo; não promover antecipadamente o candidato novo. Variáveis locais ou de Preview não comprovam Production.
5. Na futura janela expressamente autorizada, repetir backup e restauração, capturar inventário privado com `00-inventory-readonly.sql` e conferir todos os pré-requisitos. Produção não deve receber SQL enquanto vigorar a restrição somente leitura desta sessão.
6. Resolver a tentativa interrompida de `commerce_contracts_expansion` conforme o estado real verificado. No estado ensaiado, os tipos e tabelas novos estão ausentes; o procedimento do clone marca a tentativa como `--rolled-back` antes de executar o SQL reconciliado. Esse comando só altera o histórico: não desfaz DDL. Não marcar como revertida sem inspecionar efeitos parciais.
7. Executar individualmente as oito reconciliações na ordem abaixo, parando no primeiro erro. Usar executor SQL com parada em erro, conexão não pooled, schema `public` confirmado e evidência de cada transação. Conferir todos os efeitos antes de `prisma migrate resolve --applied <nome>`. O comando de resolve não executa o SQL. Não antecipar registros de sucesso, editar `_prisma_migrations` à mão nem modificar migrations históricas.
8. Executar `prisma migrate deploy` para as dez migrations restantes. Repetir o inventário antes da carga de preços e comparar os fingerprints de preço/estoque/pedido. O preenchimento auditado de `Cart.lojaID`/`CartItem.lojaID` é esperado; não exigir que seus nulos sejam preservados.
9. Executar `99-postflight-readonly.sql`: todas as consultas devem retornar zero linhas. Conferir equivalência completa de schema separadamente; ausência de pendências e presença das quatro colunas são verificações mínimas. Os fingerprints resumidos não substituem auditoria integral de pedidos, estoque/reservas, pontos e vínculos.
10. Somente após aprovação do schema, publicar o candidato com manutenção, validar o código exato implantado, renovar prévia e evidências, executar carga auditada e seguir os gates de pagamentos/abertura do roteiro original. O backup desta preparação não substitui o backup da janela. Não reverter código para uma versão que ignore `priceAuthority` após a importação.

| Ordem | Migration reconciliada | Preservação especial |
|---|---|---|
| 1 | `20261004000000_commerce_contracts_expansion` | 18 colunas existentes entre 21 adições; criar o restante, tipos, tabelas, índices e constraints |
| 2 | `20261005000000_purchase_tenant_scope` | Duas colunas existentes; manter validação de vínculos e backfill transacional |
| 3 | `20261005020000_order_command_receipts` | Duas colunas existentes; manter índice e checks de recibo |
| 4 | `20261005030000_catalog_revision` | `catalogVersion` existente; manter check |
| 5 | `20261005050000_loyalty_lot_accounting` | Nove adições de coluna; preservar saldos históricos e criar constraints |
| 6 | `20261005070000_freight_authority` | Sete adições de coluna; criar revisões, funções e gatilhos |
| 7 | `20261005080000_payment_plan_authority` | Nove adições de coluna; preservar flags e criar checks/gatilho |
| 8 | `20261005090000_checkout_intent_authority` | Três adições de coluna; criar protocolo, vínculos, índices e gatilhos |

A ordem reproduz o ensaio existente; `migrate deploy` completa as demais migrations em sua ordem histórica. Não executar os oito arquivos por wildcard nem acrescentar migrations ao build como tentativa de recuperação.

## Comandos de preparação e validação

```powershell
npm run prepare:segundo-valor:migrations
node --test tests/scripts/hml-preview-target.test.mjs tests/scripts/restored-clone-tools.test.mjs tests/scripts/second-value-migration-plan.test.mjs
npm run inspect:segundo-valor:migrations-producao
node scripts/compare-production-migration-columns.mjs
npm run preview:segundo-valor:producao
npm run test:segundo-valor:backup-producao -- --report=artifacts/production-release/second-value-preview-20261219171125-6d8eb0.json
```

O último comando lê o comercial para backup privado e modifica exclusivamente o clone. Exige Docker ativo. O caminho de relatório acima é desta sessão; usar uma prévia nova no próximo ensaio. Não enviar dump, preços detalhados ou credenciais ao Git.

## Validação desta sessão

- 11 testes de scripts aprovados, incluindo rejeição de SQL histórico alterado, recusa de migrations desconhecidas e de `--apply`, preservação dos comandos de integridade e geração sem URL de banco válida.
- Checagem de sintaxe dos scripts alterados aprovada.
- Novo ensaio concluído com `PASSED`, de 17:11:37 a 17:12:59 de 19/12/2026 (São Paulo): backup restaurado em PostgreSQL 18 descartável, oito reconciliações e migrations restantes aprovadas, sete verificações HTTP aprovadas. Antes da carga, os fingerprints de produtos/preços/estoques/pedidos permaneceram iguais. No clone, a importação alterou 509 produtos, gerou 52 bloqueios por preço ausente e 13 bloqueios de revisão com 13 auditorias, preservando estoque/versões de inventário e pedidos verificados pelo ensaio.
- Backup privado: `LOCALAPPDATA/logic-audit-backups/419fa55a2736d0852600ca4c812918a3`; hash do dump `a34e19127ae317b86dc5111b16eacf69f412215504478c3f1f122c37198fd018`. Não copiar dump ou chaves ao repositório. [Resumo de evidências](../../trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-MIGRATIONS-ENSAIO-2026-12-19.json).
- Pacote gerado nesta sessão: `artifacts/production-release/migration-plan-1797711083920`. As duas consultas do pacote também foram executadas em outro PostgreSQL 18 descartável com a cadeia completa de migrations: inventário válido e cinco consultas finais sem pendências. Remover `Product.priceAuthority` nesse banco de teste fez a verificação final detectar a ausência.
- Nenhuma gravação comercial, push ou mudança na configuração da Vercel foi executada. O Docker Desktop foi iniciado em segundo plano e os bancos descartáveis dos ensaios foram encerrados pelos respectivos scripts.

Continuam necessários: revisão do pacote pelo desenvolvedor, validação do candidato completo, configuração efetiva da Vercel Production/executores, decisão financeira e autorização específica de janela/commit. O procedimento não usa nem requer reset ou cópia dos dados de homologação para produção.
