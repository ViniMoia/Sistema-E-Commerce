import { z } from "zod";
import { getVariantCombinationKey } from "@/lib/product-variants";
import { externalImageUrlSchema } from "@/lib/validators/image-url";

export const productVariantSchema = z.object({
  id: z.string().optional(),
  size: z.string().trim().min(1, "Tamanho é obrigatório"),
  color: z.string().trim().min(1, "Cor é obrigatória"),
  stock: z.number().int().min(0, "Estoque não pode ser negativo"),
});

export const productVariantsSchema = z.array(productVariantSchema).min(1, "Adicione pelo menos uma variante")
  .superRefine((variants, ctx) => {
    const combinations = new Set<string>();
    const ids = new Set<string>();
    for (const variant of variants) {
      const key = getVariantCombinationKey(variant);
      if (combinations.has(key)) {
        ctx.addIssue({ code: "custom", message: "Não repita a mesma combinação de tamanho e cor." });
      }
      if (variant.id && ids.has(variant.id)) {
        ctx.addIssue({ code: "custom", message: "Não repita o ID da variante." });
      }
      combinations.add(key);
      if (variant.id) ids.add(variant.id);
    }
  });

export const productFiltersSchema = z.object({
  name: z.string().optional(),
  minPrice: z.coerce.number().optional(),
  maxPrice: z.coerce.number().optional(),
  lojaId: z.string().optional(),
  brandSlug: z.string().optional(),
  tags: z
    .union([
      z.array(z.string()),
      z.string().transform((str) => str.split(",").map((s) => s.trim()).filter(Boolean))
    ])
    .optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(24),
  sortBy: z.enum(["relevance", "price_asc", "price_desc", "newest"]).optional().default("newest"),
});

export const catalogFilterQuerySchema = productFiltersSchema;

export const createProductSchema = z.object({
  name: z.string().min(3, "Nome deve ter pelo menos 3 caracteres"),
  description: z.string().min(10, "Descrição deve ter pelo menos 10 caracteres"),
  price: z.number().min(0.01, "Preço deve ser maior que zero"),
  pixPrice: z.number().positive().nullable().optional(),
  imageUrl: externalImageUrlSchema,
  galleryUrls: z.array(externalImageUrlSchema).optional().default([]),
  isFeaturedHero: z.boolean().optional().default(false),
  heroBannerUrl: externalImageUrlSchema.nullable().optional(),
  stock: z.number().int().min(0),
  stockBuffer: z.number().int().min(0, "Buffer de estoque não pode ser negativo").optional().default(1),
  lojaID: z.string().uuid("ID da loja inválido").optional(),
  variants: productVariantsSchema,
});

export const updateProductSchema = createProductSchema.partial().extend({
  variants: productVariantsSchema.optional(),
  expectedCatalogVersion: z.number().int().min(0).optional(),
});
