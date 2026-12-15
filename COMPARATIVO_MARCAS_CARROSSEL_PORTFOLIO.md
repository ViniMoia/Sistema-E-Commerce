# Comparativo: Filtros de Pesquisa, Carrossel de Marcas e Portfólio

## Visão Geral da Arquitetura

Na implementação atual do e-commerce, tanto o **Carrossel de Marcas** ([BrandMinimalistCarousel.tsx](components/catalog/BrandMinimalistCarousel.tsx)) quanto os **Filtros de Pesquisa do Catálogo** ([HomeClient.tsx](components/home/HomeClient.tsx) / [app/page.tsx](app/page.tsx)) consomem a mesma fonte de dados: a função `getBrandsWithProductCount` ([services/brand.service.ts](services/brand.service.ts)).

Como `getBrandsWithProductCount` retorna **todas as marcas com `isActive: true`** no banco de dados (sem filtrar por `productCount > 0`), **todas as 18 marcas** cadastradas aparecem simultaneamente no carrossel da interface e nos filtros de pesquisa — inclusive **5 marcas que atualmente não possuem nenhum produto cadastrado no portfólio**.

---

## 1. Marcas presentes no Portfólio (com produtos cadastrados)

Total: **13 marcas** (**149 produtos** vinculados).

| Marca | Slug | Logo | Produtos no Portfólio | No Carrossel? | Nos Filtros? |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **Vonixx** | `vonixx` | `/brands/vonixx.svg` | 47 | Sim | Sim |
| **Cadillac** | `cadillac` | `/brands/cadillac.svg` | 18 | Sim | Sim |
| **Easytech** | `easytech` | `/brands/easytech.svg` | 16 | Sim | Sim |
| **Sigma Tools** | `sigma-tools` | `/brands/sigmatools.svg` | 14 | Sim | Sim |
| **Zacs** | `zacs` | `/brands/zacs.svg` | 13 | Sim | Sim |
| **Soft99** | `soft99` | `/brands/soft99.svg` | 10 | Sim | Sim |
| **Kers** | `kers` | `/brands/kers.svg` | 7 | Sim | Sim |
| **Kärcher** | `karcher` | `/brands/karcher.svg` | 7 | Sim | Sim |
| **Autoamerica** | `autoamerica` | `/brands/autoamerica.svg` | 6 | Sim | Sim |
| **IPC Brasil** | `ipc` | `/brands/ipc.svg` | 5 | Sim | Sim |
| **Nobrecar** | `nobrecar` | `/brands/nobrecar.svg` | 3 | Sim | Sim |
| **Lincoln** | `lincoln` | `/brands/lincoln.svg` | 2 | Sim | Sim |
| **WAP** | `wap` | `/brands/wap.svg` | 1 | Sim | Sim |

---

## 2. Marcas AUSENTES do Portfólio (0 produtos cadastrados)

Total: **5 marcas** que aparecem no carrossel de marcas e nos filtros de pesquisa, mas retornam **lista vazia** ao serem selecionadas.

| Marca | Slug | Logo | Produtos no Portfólio | No Carrossel? | Nos Filtros? |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **Meguiar's** | `meguiars` | `/brands/meguiars.svg` | 0 | Sim | Sim |
| **Nasiol** | `nasiol` | `/brands/nasiol.svg` | 0 | Sim | Sim |
| **Protelim** | `protelim` | `/brands/protelim.svg` | 0 | Sim | Sim |
| **Sandet** | `sandet` | `/brands/sandet.svg` | 0 | Sim | Sim |
| **Sonax** | `sonax` | `/brands/sonax.svg` | 0 | Sim | Sim |

---

## 3. Pontos de Atenção

- **Experiência do usuário**: Ao clicar em **Meguiar's**, **Nasiol**, **Protelim**, **Sandet** ou **Sonax** no carrossel ou no filtro lateral, o catálogo exibirá zero produtos até que itens sejam vinculados a essas marcas (ou até que marcas sem produtos sejam filtradas em `getBrandsWithProductCount` / `BrandMinimalistCarousel`).
- **Arquivos de logo**: Todos os 18 slugs possuem arquivo `.svg` correspondente em `public/brands/` (inclusive há dois arquivos para Sigma Tools: `sigma-tools.svg` e `sigmatools.svg`).
