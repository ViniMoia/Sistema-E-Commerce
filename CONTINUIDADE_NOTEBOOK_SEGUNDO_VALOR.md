# Continuidade no outro notebook — Segundo Valor SMB e publicação em produção

> **Branch:** `Conclusao-notbook` (o Git não aceita espaços em nomes de branch, por isso `"Conclusao notbook"` foi criada como `Conclusao-notbook`).
> **Base remota incluída:** `origin/segundo_valor_smb` (`06fa804`) + preparação de reconciliação de migrations de 19/12/2026.
> **Referência comercial somente leitura:** `origin/main` (`ce9f6e8e271157b4e337a897915502cdb1f3626f`).
> **Atualizado em:** 24/12/2026.

Este guia reúne como baixar esta branch no outro notebook, o resumo do que já está pronto, o que ainda está pendente segundo a [especificação do segundo valor](diversos/PLANEJAMENTO_AUTOMACAO/SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md) e os roteiros de publicação, e o passo a passo completo até a subida segura para produção.

> **Importante (`AGENTS.md`):** `main` e o banco comercial permanecem **somente leitura** até aprovação explícita do commit e da janela de manutenção. Nenhum comando deste guia envia `.env`, dumps, preços detalhados ou credenciais para o Git.

---

## 1. Como baixar esta branch no outro notebook

No outro notebook, abra o **PowerShell** (ou terminal) na pasta onde o repositório está (ou onde deseja cloná-lo):

### Se o repositório já estiver clonado

```powershell
git fetch origin
git checkout -b Conclusao-notbook origin/Conclusao-notbook
# (se a branch já existir localmente, use: git switch Conclusao-notbook; git pull origin Conclusao-notbook)
git status
git log -n 5 --oneline --decorate
```

### Se for um clone novo

```powershell
git clone https://github.com/ViniMoia/Sistema-E-Commerce.git
cd Sistema-E-Commerce
git checkout -b Conclusao-notbook origin/Conclusao-notbook
```

### Instalar dependências e validar ambiente local

```powershell
npm ci
npx prisma generate
node --test tests/scripts/hml-preview-target.test.mjs tests/scripts/restored-clone-tools.test.mjs tests/scripts/second-value-migration-plan.test.mjs
```

### Arquivos que o Git **não** versiona (copiar manualmente de forma segura)

Estes arquivos são ignorados pelo `.gitignore` e precisam ser levados ao outro notebook por canal seguro (pendrive/cofre privado), **nunca** via Git:

- `.env`, `.env.local` e `.env.homologacao` (conferir que nenhum segredo seja impresso ou commitado).
- CSV de origem SMB: `material/dados/CSV/segundo_valor/08.12.2026/produtos.csv`
  - Esperado: 578 linhas, SHA-256 `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448`.
  - Conferir no PowerShell:
    ```powershell
    Get-FileHash material/dados/CSV/segundo_valor/08.12.2026/produtos.csv -Algorithm SHA256
    ```
- Opcional (apenas referência histórica; na janela de produção será gerado tudo fresco):
  - `artifacts/production-release/` (prévias comerciais com preços e `migration-plan-*`).
  - Backups privados em `%LOCALAPPDATA%\logic-audit-backups\`.

---

## 2. O que já está concluído

- **Código do segundo valor SMB e exibição:**
  - `Product.price` (preço base / cartão) e `Product.pixPrice` (PIX), importador SMB com prévia, reconciliação, auditoria e bloqueio reversível de publicação para produtos sem segundo valor.
  - Aprovação registrada em 10/12/2026 para ocultar temporariamente os **13 produtos ativos sem correspondência única no CSV**, além dos **52 sem segundo valor** (`UNMATCHED_SMB_CSV_REVIEW`).
  - Merge da branch `origin/feat/hero-carrossel-paineis` (`06fa804`) já integrado em `origin/segundo_valor_smb` e presente nesta branch `Conclusao-notbook`.
- **Inspeção somente leitura e ensaio de migrations (19/12/2026):**
  - Última migration concluída na produção: `20261003000000_complete_runtime_schema`.
  - Tentativa interrompida: `20261004000000_commerce_contracts_expansion` (iniciada em 30/11/2026).
  - 18 migrations pendentes; 8 exigem SQL de reconciliação antes de `prisma migrate resolve --applied` (e `prisma migrate deploy` para as 10 restantes).
  - Ensaio completo em PostgreSQL 18 descartável (`419fa55a2736d0852600ca4c812918a3`) passou (`PASSED`): 8 reconciliações + demais migrations + 7 checks HTTP + carga no clone (509 alterados, 52 bloqueios por falta do segundo valor, 13 bloqueios de revisão com 13 auditorias), preservando estoque/pedidos.
  - Gerador offline adicionado: `npm run prepare:segundo-valor:migrations` (com 11 testes de scripts aprovados).
- **Conferência inicial da Vercel (19/12/2026):**
  - Projeto `continental-prototipo`, domínio `continental-prototipo.vercel.app`, Production ativo em `ce9f6e8` (branch `main`), 13 variáveis cadastradas (valores ocultos).

Retrato histórico mais recente do banco comercial (19/12/2026, somente leitura — **reconfirmar antes da janela**):

| Item | Valor observado |
|---|---:|
| Produtos / variantes / pedidos | 522 / 528 / 24 |
| `Cart.lojaID` / `CartItem.lojaID` nulos | 3 / 1 |
| Colunas existentes / ausentes (`Product`/`Loja`) | `pixPrice`, `heroSlides` existem; `priceAuthority`, `publicationHoldReason` faltam |
| CSV SHA-256 | `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448` |
| Candidatos únicos no CSV | 509 (457 pares + 52 preços únicos a ocultar) |
| Ativos sem correspondência única | 13 (aprovados para ocultação temporária de revisão) |
| PIX / cartão / boleto no banco comercial | `false` / `false` / `false` |

---

## 3. O que ainda está pendente (checklist antes de subir)

Com base na [SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md](diversos/PLANEJAMENTO_AUTOMACAO/SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md), no [roteiro de publicação](diversos/PLANEJAMENTO_AUTOMACAO/ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md), na [conferência de ambientes](diversos/PLANEJAMENTO_AUTOMACAO/CONFERENCIA_AMBIENTES_PUBLICACAO_2026-12-19.md) e na [reconciliação de migrations](diversos/PLANEJAMENTO_AUTOMACAO/RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md):

1. **Validação completa do candidato (incluindo frontend/carrossel do `06fa804`):**
   - O ensaio de 19/12 rodou sobre `d5ba14c` + alterações de preparação; falta validar `npx tsc --noEmit`, testes unitários e `npm run build` sobre o candidato final com os commits do carrossel/marcas (`06fa804`).
   - Revisar o diff completo contra `origin/main` (`git diff --stat origin/main...HEAD`), pois a branch também inclui carrossel, logos de marcas e frete.
2. **Inventário efetivo da Vercel Production e executores externos (GCP):**
   - Confirmar no painel Vercel as variáveis de **Production** (e separadamente **Preview**): `DATABASE_URL`, `DIRECT_URL`, `APP_MAINTENANCE_MODE`, `CHECKOUT_PAUSED`, `PAYMENT_DEPLOYMENT_ENVIRONMENT`, `ASAAS_*`, `PAYMENT_REMOTE_ENABLED`, `PAYMENT_WORKER_ENABLED`, `PAYMENT_EXPIRATION_ENABLED`, `CRON_SECRET`, `FREIGHT_QUOTE_SECRET`, `PRICE_IMPORT_SECRET`, `SMB_PRICE_IMPORT_ENABLED=0`, `NEXT_PUBLIC_SMB_PRICE_IMPORT_ENABLED=0`, `NUVEMSHOP_CATALOG_WORKER_ENABLED=false`, `NUVEMSHOP_CATALOG_RECONCILE_ENABLED=false`, `NUVEMSHOP_SYNC_ENABLED`, `NUVEMSHOP_WEBHOOK_ENABLED`.
   - Conferir executores externos no GCP (`continental-511812`, `southamerica-east1`): `continental-hml`, `continental-hml-payments`, `continental-hml-supervision`, crons e webhooks Asaas/Nuvemshop que possam escrever no banco comercial.
3. **Decisões de negócio/spec ainda em aberto:**
   - Confirmar quais métodos (`PIX`, `CREDIT_CARD`, `BOLETO`) devem ser ligados em produção e validar credenciais Asaas **PRODUCTION** (allowlist da loja, webhook, parcelamento). Hoje os três estão `false` no banco comercial.
   - Confirmar se a condição 2 do SMB (`preco_venda_2`) vale também para boleto e cartão à vista (a política atual cobra `price` em `CREDIT_CARD` e `BOLETO`, e `pixPrice` em `PIX`).
   - Confirmar estabilidade do `id` SMB na exportação recorrente, eventual mapeamento de dois valores da Nuvemshop (mantido desligado até confirmação) e existência de produtos com múltiplas variantes de preços diferentes.
4. **Comparação completa de schema:**
   - Além das 18 colunas legadas comparadas (base/nulidade/default), comparar tamanhos/precisão, constraints, índices, funções e gatilhos no clone antes da janela.
5. **Autorização da janela e do commit exato:**
   - Obter aceite explícito do responsável para o commit candidato, a janela de manutenção e os métodos de pagamento.

---

## 4. Passo a passo completo para concluir e subir para produção

Execute **nesta ordem**, parando imediatamente se qualquer gate falhar:

### Fase A — No outro notebook (preparação e validação local)

```powershell
# 1. Conferir estado e diff completo contra origin/main
git fetch origin
git status
git diff --stat origin/main...HEAD

# 2. Validar código e testes do candidato completo
npx tsc --noEmit
node --test tests/scripts/hml-preview-target.test.mjs tests/scripts/restored-clone-tools.test.mjs tests/scripts/second-value-migration-plan.test.mjs
npm run test:unit
npm run build

# 3. Gerar pacote offline de reconciliação das migrations (não conecta ao banco)
npm run prepare:segundo-valor:migrations

# 4. Conferir ambiente local (ATENÇÃO: não comprova Vercel Production)
node scripts/check-production-environment.mjs
```

### Fase B — Revalidação somente leitura da produção e novo ensaio (exige Docker Desktop)

```powershell
# 1. Inspecionar migrations e contagens (somente leitura)
npm run inspect:segundo-valor:migrations-producao
node scripts/compare-production-migration-columns.mjs

# 2. Gerar prévia fresca do CSV contra o banco comercial (somente leitura)
npm run preview:segundo-valor:producao

# 3. Ensaiar backup criptografado + restauração + 8 reconciliações + carga no clone Docker
# (Substitua <ARQUIVO_PREVIEW> pelo JSON gerado no passo 2)
npm run test:segundo-valor:backup-producao -- --report=artifacts/production-release/<ARQUIVO_PREVIEW>.json
```

### Fase C — Janela de manutenção autorizada em produção

1. **Conferir painel Vercel Production** (tabela em [CONFERENCIA_AMBIENTES_PUBLICACAO_2026-12-19.md](diversos/PLANEJAMENTO_AUTOMACAO/CONFERENCIA_AMBIENTES_PUBLICACAO_2026-12-19.md)) e **executors/crons externos**.
2. **Ativar contenção:** `APP_MAINTENANCE_MODE=true`, `CHECKOUT_PAUSED=true`, pausar importador (`SMB_PRICE_IMPORT_ENABLED=0`, `NEXT_PUBLIC_SMB_PRICE_IMPORT_ENABLED=0`), novos workers (`NUVEMSHOP_CATALOG_WORKER_ENABLED=false`, `NUVEMSHOP_CATALOG_RECONCILE_ENABLED=false`) e escritores antigos; drenar filas/trabalhos em andamento. Confirmar a manutenção efetiva no domínio comercial.
3. **Capturar backup fresco** (menos de 2 horas antes da carga) com restauração demonstrada.
4. **Executar inventário e reconciliação do schema** (detalhado em [RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md](diversos/PLANEJAMENTO_AUTOMACAO/RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md)):
   - Rodar `00-inventory-readonly.sql` do pacote gerado por `prepare:segundo-valor:migrations`.
   - Conferir a tentativa interrompida de `20261004000000_commerce_contracts_expansion` antes de marcá-la como `--rolled-back`.
   - Aplicar individualmente as **8 reconciliações SQL** na ordem (1 a 8), com `ON_ERROR_STOP=1`, e rodar `prisma migrate resolve --applied <nome>` **somente após** cada SQL concluir sem erro.
   - Rodar `prisma migrate deploy` para as **10 migrations restantes**.
   - Rodar `99-postflight-readonly.sql` — todas as consultas devem retornar zero linhas. Conferir fingerprints de produtos/preços/estoques/pedidos.
   - **Não** rode `prisma migrate deploy` direto antes das 8 reconciliações.
5. **Promover e implantar o código** (PR aprovado para `main`), ainda com manutenção ligada, importador e novos workers desligados. Conferir rotas, logs e ausência de erro.
6. **Gerar nova prévia do CSV** no banco já migrado (`npm run preview:segundo-valor:producao`).
7. **Aplicar os preços em produção** (somente após todos os gates anteriores):
   - Usar `npm run apply:segundo-valor:producao` (`scripts/apply-second-value-production.mjs`) com os 4 parâmetros obrigatórios:
     - `--report=<arquivo>` (prévia com < 2h)
     - `--backup-id=<id>` (backup restaurado com < 2h)
     - `--actor-id=<Admin UUID>`
     - `--maintenance-evidence=<arquivo>` (`capturedAt`, `productionDeploymentId`, `approvedCommit`, `productionDeploymentCommit`, `appMaintenanceMode: true`, `checkoutPaused: true`, `oldWritersPaused: true`)
   - **Nunca** execute `apply:segundo-valor:producao` como teste.
   - Conferir ao final: 457 pares, 52 bloqueios por falta do segundo valor, 13 bloqueios de revisão, preservação de estoque/reservas/pedidos.
8. **Pagamentos e abertura supervisionada:**
   - Confirmar Asaas em modo **PRODUCTION**, allowlist da loja e webhook antes de ligar `PIX` / `CREDIT_CARD` / `BOLETO`.
   - Validar vitrine, busca, página de produto, carrinho, frete e checkout (par duplo, preço único e itens ocultos).
   - Retirar `APP_MAINTENANCE_MODE` e `CHECKOUT_PAUSED` conforme aceite comercial.
   - Ativar consumidor dedicado de catálogo somente após a transição de leases/filas prevista e monitorar um ciclo completo.

### Parada / reversão

- Se houver divergência de preço, visibilidade ou cobrança: manter/recolocar manutenção, pausar importador/workers e preservar pedidos.
- **Não** fazer rollback de código para uma versão antiga que ignore `priceAuthority` após o CSV já ter sido aplicado. Corrigir preços com novo plano compensatório.

---

## 5. Documentos de referência no repositório

- [SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md](diversos/PLANEJAMENTO_AUTOMACAO/SPEC_SEGUNDO_VALOR_SMB_NUVEMSHOP_CARDS.md)
- [ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md](diversos/PLANEJAMENTO_AUTOMACAO/ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md)
- [PASSAGEM_SEGUNDO_VALOR_DESENVOLVEDOR_2026-12-11.md](diversos/PLANEJAMENTO_AUTOMACAO/PASSAGEM_SEGUNDO_VALOR_DESENVOLVEDOR_2026-12-11.md)
- [CONFERENCIA_AMBIENTES_PUBLICACAO_2026-12-19.md](diversos/PLANEJAMENTO_AUTOMACAO/CONFERENCIA_AMBIENTES_PUBLICACAO_2026-12-19.md)
- [RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md](diversos/PLANEJAMENTO_AUTOMACAO/RECONCILIACAO_MIGRATIONS_SEGUNDO_VALOR_2026-12-19.md)
- [Evidência do ensaio de 19/12/2026](trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-MIGRATIONS-ENSAIO-2026-12-19.json)
