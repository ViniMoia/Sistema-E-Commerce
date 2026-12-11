# Passagem ao desenvolvedor — segundo valor SMB e bloqueio de publicação

**Data:** 11/12/2026
**Repositório:** `ViniMoia/Sistema-E-Commerce`
**Branch de trabalho:** `segundo_valor_smb` (antes `bloqueio_publicacao_smb`)
**Base comercial conhecida:** `origin/main` em `ce9f6e8e271157b4e337a897915502cdb1f3626f`
**Homologação remota conhecida:** `origin/homologacao_teste` em `59e61492dc982feb2f1aecee888a0fcfdc19bdd3`

## Ponto de partida

Obtenha a branch `segundo_valor_smb` do GitHub e revise seu histórico e o diff completo contra `origin/main`. Ela inclui, além do segundo valor, trabalho de carrossel, frete e integração de catálogo. O código e os ensaios estão versionados; **não houve publicação do segundo valor no banco comercial, merge em `main` nem abertura da loja comercial com os novos preços**. A aprovação do responsável para ocultar os 13 produtos sem correspondência única no CSV foi registrada no pacote. Não há aprovação para executar a publicação comercial sem nova conferência da configuração, janela e commit exato. As evidências datadas de 08 e 10/12 citam o nome anterior da branch; seus commits continuam no histórico da branch renomeada.

O roteiro operacional detalhado é [ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md](ROTEIRO_PUBLICACAO_SEGUNDO_VALOR_PRODUCAO_2026-12-10.md). A evidência estruturada está em [L-SEGUNDO-VALOR-PRODUCAO-PRONTIDAO-2026-12-10.json](../../trabalho_em_dupla/evidencias/L-SEGUNDO-VALOR-PRODUCAO-PRONTIDAO-2026-12-10.json). Leia também [AGENTS.md](../../AGENTS.md): `main` e o banco de origem são somente leitura nesta etapa.

## O que foi construído e validado

- Preço 1 para PIX e boleto; preço 2 para cartão. Cards mostram `PREÇO` e o valor secundário `no PIX`. Checkout usa a condição correspondente ao meio de pagamento.
- Importador SMB com prévia, reconciliação e auditoria; produtos sem segundo valor recebem bloqueio local de publicação e desaparecem das consultas públicas. A reexibição dos produtos vinculados ao CSV ocorre quando o segundo valor válido é importado. Os 13 sem vínculo inequívoco exigem revisão manual antes de retirar seu bloqueio.
- Carga e compra foram verificadas em homologação/cópia isolada. O responsável validou visualmente o fluxo de compra. O ensaio de produção usou backup restaurado em PostgreSQL descartável, concluiu migrations no clone e passou sete verificações HTTP. O banco comercial foi acessado somente em leitura.
- Foram identificados 509 produtos associados de forma única ao CSV: 457 com dois valores e 52 sem segundo valor, a ocultar. Outros 13 produtos ativos sem correspondência única foram aprovados para ocultação temporária. A loja comercial tinha 522 produtos, 528 variantes e 24 pedidos na última leitura. Esses números são retratos de 10/12/2026; não os assuma atuais.

## Dados e artefatos que o Git não contém

- CSV de origem: `material/dados/CSV/segundo_valor/08.12.2026/produtos.csv`, 578 linhas, SHA-256 `95923c433f9de9f4bbd54294ab8032f2635effcb32e968118ee9110694b7c448`. Confirme a existência e o hash no ambiente de trabalho; o arquivo comercial não deve ser presumido a partir do Git.
- Prévia detalhada: `artifacts/production-release/second-value-preview-2026-12-10.json`, ignorada pelo Git porque contém preços comerciais. Gere prévia nova antes de qualquer operação; a antiga não serve como autorização nem como estado atual.
- Backup privado do ensaio: `LOCALAPPDATA/logic-audit-backups/5ecbe7267e913fdf8a43dfb7aaa0b987`. Não enviar dump, `.env` ou credenciais para o repositório.

## Situação operacional e impedimentos

1. A configuração **efetiva de Production na Vercel** ainda não foi confirmada. As capturas fornecidas mostram nomes de variáveis no escopo `Preview` da branch `homologacao_teste`, com valores ocultos. Isso não comprova os valores de Production nem os da nova branch.
2. A Preview Vercel de homologação permaneceu em manutenção. A branch de passagem tem uma proteção de build: sua Preview só compila se apontar para o host Neon de homologação fixado, `APP_MAINTENANCE_MODE=true` e os novos workers/importador desligados. Como as variáveis mostradas estavam restritas a `homologacao_teste`, a Preview da nova branch pode falhar até receber configuração segura específica. **Não remova a proteção para fazer o build passar.**
3. No banco comercial, a última migration concluída era `20261003000000_complete_runtime_schema`; havia 18 pendentes e a `20261004000000_commerce_contracts_expansion` estava interrompida. O ensaio conciliou oito migrations especiais somente no clone. Não rode `prisma migrate deploy` diretamente no banco comercial antes da reconciliação detalhada no roteiro.
4. PIX, cartão e boleto estavam `false` na configuração efetiva da loja comercial. A simulação local não comprova credenciais Asaas de produção, webhook ou liquidação real. Ative métodos em etapas após validação do gateway e da operação financeira.
5. O importador de produção (`scripts/apply-second-value-production.mjs`) está preparado com travas de prévia, backup, ator Admin, commit implantado e evidência de manutenção. Ele **não foi executado no banco comercial**.

## Próximas ações recomendadas

1. Conferir `git status`, histórico, diff contra `origin/main`, CI e testes relevantes. Revisar o escopo adicional de carrossel/frete antes de propor merge.
2. Conferir no painel Vercel as variáveis **Production** e as variáveis efetivas da Preview da branch de passagem: banco/loja, manutenção e checkout, Asaas/parcelas, flags Nuvemshop e workers. Registrar apenas presença, escopo e valores não secretos; não copiar segredos. Configurar a Preview exclusivamente com banco de homologação e manutenção antes de esperar build verde.
3. Repetir o inventário somente leitura do banco comercial e a prévia do CSV. Comparar resultados com o roteiro e investigar qualquer diferença.
4. Planejar janela, backup fresco com restauração demonstrada, reconciliação das migrations, implantação do código, carga dos 509 produtos, ocultação auditada dos 52 + 13, validação de pagamentos e abertura supervisionada, nesta ordem e com os gates do roteiro.
5. Solicitar aceite específico do responsável para o commit e a janela comercial depois de apresentar os resultados atualizados. Até esse aceite, manter `main` e banco comercial somente leitura.

## Comandos de orientação local

```powershell
git fetch origin
git switch segundo_valor_smb
git diff --stat origin/main...HEAD
node --test tests/scripts/hml-preview-target.test.mjs
npm run test:unit
```

`npm run preview:segundo-valor:producao` é apenas leitura, mas usa o destino comercial; execute somente no ambiente operacional autorizado e confira o relatório gerado. `npm run test:segundo-valor:backup-producao` lê a produção para criar um backup privado e ensaiar no clone; exige acesso e espaço local adequados. **Não execute `npm run apply:segundo-valor:producao` como teste.**
