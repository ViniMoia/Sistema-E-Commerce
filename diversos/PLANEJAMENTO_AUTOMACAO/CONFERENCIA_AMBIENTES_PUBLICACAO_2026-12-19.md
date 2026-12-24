# Conferência dos ambientes para publicação do segundo valor

Data: 19/12/2026. Referências: `origin/main` em `ce9f6e8` e candidato observado em `06fa804`. Complementa o roteiro de publicação e o relatório de reconciliação de 19/12.

## Estado verificado

O comando `node scripts/check-production-environment.mjs` passou na configuração local, carregando `.env.local` e `.env`. O alvo financeiro local é SANDBOX, com pagamentos remotos, executor financeiro e expiração desligados. Isso não constitui evidência da Vercel Production.

A consulta direta dos painéis está pendente por falta de uma conexão operacional nesta sessão. As capturas fornecidas pelo responsável confirmam o projeto Vercel `continental-prototipo`, ambiente Production, branch `main`, atribuição automática de domínio habilitada e domínio `continental-prototipo.vercel.app`. A aba Project apresenta 13 variáveis, todas com escopo Production e valores ocultos. A aba Shared informa que não há variáveis compartilhadas vinculadas. Variáveis de sistema estão habilitadas. Ainda falta confirmar o deployment em tráfego e os valores efetivos.

Variáveis cadastradas nas capturas: `CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `LOJA_ID`, `DEFAULT_LOJA_SLUG`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `DIRECT_URL`, `ASAAS_API_KEY`, `ASAAS_API_URL`, `ASAAS_WEBHOOK_TOKEN`. As demais variáveis da tabela não aparecem no inventário do projeto. A captura de Deployments mostra o deployment Production ativo em `ce9f6e8`, branch `main`, status Ready, datado de 6/11. A revisão contém as travas `APP_MAINTENANCE_MODE` e `CHECKOUT_PAUSED`; sua efetividade após configuração ainda depende de teste na janela autorizada.

As referências históricas do GCP em `origin/main`, especialmente `trabalho_em_dupla/evidencias/V-RETOMADA-GCP-2026-10-23.json`, registram serviços de homologação e devem ser reconferidas antes da publicação.

## Vercel: inventário para o responsável pelo painel

Abrir o projeto comercial e conferir Settings → Environment Variables, escopo Production. Registrar somente flags, presença de segredos, identidade do destino e revisão implantada. Anotar separadamente a configuração de Preview da branch de trabalho.

| Item | Estado efetivo Production (preencher) | Condição planejada na janela |
|---|---|---|
| Deployment e commit atendendo o domínio comercial | `ce9f6e8`, Ready, Production ativo na captura | Revisão compatível com o schema até a migração |
| `DATABASE_URL`, `DIRECT_URL` | Pendente | Ambas no banco comercial previsto, conexão direta disponível para migração |
| `APP_MAINTENANCE_MODE` | Pendente | `true` e manutenção efetivamente verificada |
| `CHECKOUT_PAUSED` | Pendente | `true` |
| `PAYMENT_DEPLOYMENT_ENVIRONMENT` | Pendente | `PRODUCTION` quando declarado |
| `ASAAS_ACCOUNT_SCOPE`, `ASAAS_API_URL` | Pendente | Conta comercial confirmada e alvo Production |
| `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_ENABLED_LOJA_IDS` | Pendente | Presença e vínculo com a loja comercial verificados |
| `PAYMENT_REMOTE_ENABLED`, `PAYMENT_WORKER_ENABLED`, `PAYMENT_EXPIRATION_ENABLED` | Pendente | Contenção coordenada durante a janela, preservando eventos e trabalhos em andamento |
| `ASAAS_INSTALLMENTS_APPROVED` | Pendente | Conforme aceite financeiro |
| `CRON_SECRET`, `FREIGHT_QUOTE_SECRET`, `PRICE_IMPORT_SECRET` | Pendente | Presença e compatibilidade de configuração verificadas |
| `SMB_PRICE_IMPORT_ENABLED`, `NEXT_PUBLIC_SMB_PRICE_IMPORT_ENABLED` | Pendente | `0` durante implantação inicial |
| `NUVEMSHOP_CATALOG_WORKER_ENABLED`, `NUVEMSHOP_CATALOG_RECONCILE_ENABLED` | Pendente | `false` durante implantação inicial |
| `NUVEMSHOP_SYNC_ENABLED`, `NUVEMSHOP_WEBHOOK_ENABLED` | Pendente | Revisar estratégia de contenção e preservação de eventos |
| Configuração Preview | Pendente | Banco fixado de homologação, manutenção `true`, importador e novos consumidores desligados |

Os valores planejados para a janela não são uma instrução para alteração imediata das variáveis. Conferir a revisão implantada e o comportamento da manutenção antes de iniciar qualquer mudança de schema. Uma alteração no painel não comprova o comportamento das revisões que atendem tráfego.

## Executores externos

Conferir o projeto GCP `continental-511812`, região `southamerica-east1`, conforme referências históricas. Identificar destinos e revisões do serviço `continental-hml`, jobs `continental-hml-payments` e `continental-hml-supervision` e eventuais executores comerciais. Verificar agendamentos, filas, endereços de destino, execuções em andamento, possibilidade de retry e contenção. Conferir também webhooks Asaas/Nuvemshop e outros processos que possam escrever no banco comercial. Não presumir que os recursos históricos permanecem ativos ou que escrevem na produção.

O coletor existente `scripts/collect-operational-readiness.py` pode consultar metadados GCP de homologação quando o SDK e a autenticação estiverem disponíveis. A abrangência dele é limitada aos recursos definidos no script. O inventário comercial precisa incluir qualquer outro executor identificado.

## Retorno para aprovação

Registrar data, responsável, projeto/escopo, deployment/commit, resultado das conferências e divergências. Validar destino comercial, plano de manutenção e contenção, backup fresco, reconciliação e critérios de parada no roteiro. A autorização da janela e do commit deve preceder a operação comercial. Segredos, tokens e URLs com senha devem permanecer nos respectivos cofres ou painéis.
