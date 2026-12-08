"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useCartStore } from "@/store/cart.store";
import { useCart } from "@/components/providers/CartProvider";
import { getOptimizedImageUrl, formatProductTitle } from "@/lib/utils";
import HeroCarousel, { type HeroCatalogFilterTarget } from "./HeroCarousel";
import type { ResolvedHeroSlide } from "@/lib/hero/resolve-hero-slides";
import { BrandMinimalistCarousel } from "@/components/catalog/BrandMinimalistCarousel";
import { CatalogFreeSidebar } from "@/components/catalog/CatalogFreeSidebar";
import { CatalogToolbar } from "@/components/catalog/CatalogToolbar";
import { CatalogDrawer } from "@/components/catalog/CatalogDrawer";
import { BrandSummary } from "@/components/catalog/BrandHoverFlyout";
import { useProductFilters, FilterableProduct } from "@/hooks/useProductFilters";
import { ProductFreightCalculator } from "@/components/catalog/ProductFreightCalculator";
import { CatalogPagination } from "@/components/catalog/CatalogPagination";
import { StorePresentationSection } from "./StorePresentationSection";
import { StoreLocationSection } from "./StoreLocationSection";
import { Footer } from "@/components/Footer";
import { ArrowLeft } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { getVariantOptions, matchesVariantTerm, resolveCatalogVariant } from "@/lib/product-variants";

/**
 * CONFIGURAÇÃO DO MODO DE LAYOUT DO CATÁLOGO (EXPERIMENTO REVERSÍVEL)
 * "drawer"  -> Proposta Recomendada: Vitrine 100% centralizada + Toolbar com Gaveta Off-Canvas
 * "sidebar" -> Design Anterior: Barra lateral fixa à esquerda + Grid deslocado
 */
export const CATALOG_LAYOUT_MODE: "drawer" | "sidebar" = "drawer";
const catalogCurrency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export type Product = FilterableProduct;

interface LojaInfo {
  name: string;
  description: string;
  coverImageUrl?: string;
  whatsappNumber?: string | null;
  heroSlides?: unknown;
}

// SVG Icons
const Icons = {
  ArrowLeft: () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6"></polyline>
    </svg>
  ),
  ShoppingBag: ({ className = "" }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>
      <line x1="3" y1="6" x2="21" y2="6"></line>
      <path d="M16 10a4 4 0 0 1-8 0"></path>
    </svg>
  )
};

export function getProductStockSummary(prod: Product) {
  const buffer = Math.max(0, prod.stockBuffer ?? 1);
  const variants = prod.productVariants || [];
  const hasVariants = variants.length > 0;
  const totalPhysical = hasVariants
    ? variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0)
    : Math.max(0, prod.stock);
  const availableOnline = hasVariants
    ? variants.reduce((sum, v) => sum + Math.max(0, v.stock - buffer), 0)
    : Math.max(0, prod.stock - buffer);
  const isExclusivePhysical = availableOnline <= 0 && totalPhysical > 0;
  const isOutOfStock = totalPhysical <= 0;
  return { buffer, totalPhysical, availableOnline, isExclusivePhysical, isOutOfStock };
}

export default function HomeClient({
  initialProducts,
  initialBrands = [],
  lojaInfo,
  resolvedHeroSlides,
}: {
  initialProducts: Product[];
  initialBrands?: BrandSummary[];
  lojaInfo: LojaInfo | null;
  resolvedHeroSlides?: ResolvedHeroSlide[];
}) {
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const [isCatalogDrawerOpen, setIsCatalogDrawerOpen] = useState(false);
  const addToCart = useCartStore(state => state.addToCart);
  const isAddingToCart = useCartStore(state => state.isMutating);
  const { setIsOpen } = useCart();
  const { toast } = useToast();
  const selectedVariants = selectedProduct?.productVariants ?? [];
  const variantOptions = getVariantOptions(selectedVariants);

  // Hook desacoplado de filtragem, contagem de marcas e paginação (SOLID / SRP)
  const {
    searchQuery,
    setSearchQuery,
    selectedBrand,
    setSelectedBrand,
    selectedTags,
    handleToggleTag,
    selectedPriceRange,
    setSelectedPriceRange,
    handleClearAllFilters,
    brandsWithCounts,
    filteredProducts,
    paginatedProducts,
    currentPage,
    setCurrentPage,
    totalPages,
    pageSize,
    startIndex,
    endIndex,
    totalCount,
    filteredCount,
  } = useProductFilters({
    initialProducts,
    initialBrands,
  });

  const catalogSectionRef = useRef<HTMLElement | null>(null);

  // Transição de página com scroll suave de volta ao topo do catálogo
  const handlePageChange = useCallback((newPage: number) => {
    setCurrentPage(newPage);
    if (catalogSectionRef.current) {
      catalogSectionRef.current.scrollIntoView({ behavior: "smooth" });
    } else {
      const el = document.getElementById("catalogo");
      el?.scrollIntoView({ behavior: "smooth" });
    }
  }, [setCurrentPage]);

  // Sync active image when product opens
  useEffect(() => {
    if (selectedProduct) {
      setActiveImage(selectedProduct.imageUrl);
    } else {
      setActiveImage(null);
    }
  }, [selectedProduct]);

  // Flashlight Effect Tracking
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    e.currentTarget.style.setProperty('--mouse-x', `${x}px`);
    e.currentTarget.style.setProperty('--mouse-y', `${y}px`);
  };

  const openProduct = (product: Product) => {
    setSelectedSize(null);
    setSelectedColor(null);
    setSelectedProduct(product);
  };

  const handleBuy = async (e: React.MouseEvent, product?: Product) => {
    e.stopPropagation();
    if (useCartStore.getState().isMutating) return;
    const prod = product || selectedProduct;
    if (!prod) return;

    const stockSummary = getProductStockSummary(prod);
    if (stockSummary.isOutOfStock) {
      toast({
        title: "Produto indisponível",
        description: "Este produto está sem estoque.",
        variant: "destructive",
      });
      return;
    }
    if (stockSummary.isExclusivePhysical) {
      toast({
        title: "Disponível na Loja Física",
        description: "A última unidade deste produto está reservada para compra presencial na loja física.",
      });
      return;
    }

    const variants = prod.productVariants || [];
    const options = getVariantOptions(variants);
    // Os cards resolvem a variante do próprio produto, sem reutilizar seleções da tela anterior.
    if (product && options.hasRealVariants) {
      openProduct(prod);
      return;
    }
    const variant = resolveCatalogVariant(
      variants,
      product ? null : selectedSize,
      product ? null : selectedColor,
      stockSummary.buffer,
    );
    if (options.hasRealVariants && !variant) {
      const missing = [
        options.hasRealSizes && !selectedSize ? "um tamanho" : null,
        options.hasRealColors && !selectedColor ? "uma cor" : null,
      ].filter(Boolean);
      toast({
        title: "Selecione uma opção",
        description: missing.length > 0
          ? "Selecione " + missing.join(" e ") + " para continuar."
          : "Esta combinação está indisponível para compra online.",
        variant: "destructive",
      });
      return;
    }
    if (variants.length > 0 && !variant) {
      toast({ title: "Produto indisponível online", description: "Este produto está reservado para a loja física ou sem estoque.", variant: "destructive" });
      return;
    }
    try {
      const adding = addToCart(variant?.id ?? null, prod.id, 1);
      setIsOpen(true);
      await adding;
    } catch (error) {
      toast({
        title: useCartStore.getState().hasUnresolvedMutation ? "Confira a alteração no carrinho" : "Não foi possível adicionar ao carrinho",
        description: error instanceof Error ? error.message : "Tente novamente.",
        variant: "destructive",
      });
    }
  };

  // --- PRODUCT DETAILED VIEW ---
  if (selectedProduct) {
    const selectedSummary = getProductStockSummary(selectedProduct);
    const selectedBuffer = selectedSummary.buffer;

    return (
      <div className="min-h-screen bg-catalog-bg text-catalog-text px-6 pt-24 pb-6 md:px-12 md:pt-28 md:pb-12 fade-in selection:bg-catalog-gold/30">
        <div className="max-w-7xl mx-auto">

          {/* Navigation */}
          <button 
            onClick={() => {
              setSelectedProduct(null);
              setSelectedSize(null);
              setSelectedColor(null);
            }}
            className="inline-flex items-center text-catalog-muted hover:text-white transition-colors group w-fit cursor-pointer mb-8 md:mb-12"
          >
            <span className="group-hover:-translate-x-1 transition-transform duration-300">
              <ArrowLeft className="w-4 h-4 text-catalog-gold" />
            </span>
            <span className="ml-2 tracking-widest uppercase text-xs font-bold font-mono whitespace-nowrap">
              Voltar às compras
            </span>
          </button>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 lg:gap-20 items-center">
            {/* Image & Gallery Column */}
            <div className="flex flex-col gap-4 animate-in" style={{ animationDelay: '0.1s' }}>
              {/* Main Image Container */}
              <div className="bg-catalog-card border border-catalog-gold/45 p-8 md:p-12 rounded-[2rem] flex justify-center shadow-xl relative overflow-hidden">
                <img 
                  src={getOptimizedImageUrl(activeImage || selectedProduct.imageUrl, 800, 800)} 
                  alt={selectedProduct.name}
                  className="max-h-[50vh] md:max-h-[60vh] object-contain bg-white rounded-2xl p-6 transition-opacity duration-300"
                />
              </div>

              {/* Gallery Thumbnails */}
              {selectedProduct.galleryUrls && selectedProduct.galleryUrls.length > 0 && (
                <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide">
                  <button
                    onClick={() => setActiveImage(selectedProduct.imageUrl)}
                    className={`shrink-0 rounded-xl overflow-hidden border-2 transition-all ${
                      (activeImage || selectedProduct.imageUrl) === selectedProduct.imageUrl 
                        ? 'border-catalog-gold opacity-100 scale-100 shadow-md' 
                        : 'border-catalog-gold/30 opacity-60 hover:opacity-100 scale-95'
                    }`}
                  >
                    <img 
                      src={getOptimizedImageUrl(selectedProduct.imageUrl, 100, 100)} 
                      alt="Principal"
                      className="w-20 h-20 object-cover bg-white"
                    />
                  </button>
                  {selectedProduct.galleryUrls.map((url, idx) => (
                    <button
                      key={idx}
                      onClick={() => setActiveImage(url)}
                      className={`shrink-0 rounded-xl overflow-hidden border-2 transition-all ${
                        activeImage === url 
                          ? 'border-catalog-gold opacity-100 scale-100 shadow-md' 
                          : 'border-catalog-gold/30 opacity-60 hover:opacity-100 scale-95'
                      }`}
                    >
                      <img 
                        src={getOptimizedImageUrl(url, 100, 100)} 
                        alt={`Galeria ${idx + 1}`}
                        className="w-20 h-20 object-cover bg-white"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            {/* Product Info */}
            <div className="space-y-6 md:space-y-8 animate-in min-w-0 w-full" style={{ animationDelay: '0.2s' }}>
              <div className="min-w-0 w-full">
                <span className="text-catalog-gold bg-transparent px-3 py-1 rounded border border-catalog-gold/45 uppercase tracking-[0.2em] text-xs font-mono font-bold inline-block mb-4 md:mb-6">
                  Catálogo
                </span>
                <h1 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-semibold tracking-tight text-catalog-text leading-tight break-words [overflow-wrap:anywhere]">
                  {formatProductTitle(selectedProduct.name)}
                </h1>
              </div>
              
              <p className="text-catalog-muted text-base md:text-lg leading-relaxed font-light">
                {selectedProduct.description}
              </p>
              
              {/* Exige somente as dimensões que possuem opções distintas. */}
              {variantOptions.hasRealVariants && (
                <div className="pt-2 pb-2 space-y-6">
                  {variantOptions.hasRealSizes && (
                    <fieldset>
                      <legend className="text-sm font-bold text-catalog-muted uppercase tracking-widest mb-3">Selecione o Tamanho</legend>
                      <div className="flex flex-wrap gap-3">
                        {variantOptions.sizes.map((size) => {
                          const isAvailable = selectedVariants.some((v) => matchesVariantTerm(v.size, size) && (v.stock - selectedBuffer) > 0);
                          const isPhysicalOnly = !isAvailable && selectedVariants.some((v) => matchesVariantTerm(v.size, size) && v.stock > 0);
                          return (
                            <button
                              key={size}
                              type="button"
                              aria-pressed={selectedSize === size}
                              onClick={() => {
                                setSelectedSize(size);
                                if (selectedColor && !selectedVariants.some((v) =>
                                  matchesVariantTerm(v.size, size) &&
                                  matchesVariantTerm(v.color, selectedColor) && (v.stock - selectedBuffer) > 0
                                )) setSelectedColor(null);
                              }}
                              disabled={!isAvailable}
                              title={isPhysicalOnly ? "Disponível apenas na loja física" : undefined}
                              className={"px-5 py-2 rounded-full border text-sm font-medium transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-catalog-gold " + (
                                selectedSize === size
                                  ? 'border-catalog-gold bg-catalog-gold/20 text-catalog-text'
                                  : !isAvailable
                                    ? 'border-neutral-900 bg-neutral-950 text-neutral-600 cursor-not-allowed opacity-50'
                                    : 'border-catalog-gold/30 bg-transparent text-catalog-muted hover:border-catalog-gold/70 hover:text-catalog-text'
                              )}
                            >
                              {size}
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                  {variantOptions.hasRealColors && (
                    <fieldset>
                      <legend className="text-sm font-bold text-catalog-muted uppercase tracking-widest mb-3">Selecione a Cor</legend>
                      <div className="flex flex-wrap gap-3">
                        {variantOptions.colors.map((color) => {
                          const isAvailable = selectedVariants.some((v) =>
                            matchesVariantTerm(v.color, color) && (v.stock - selectedBuffer) > 0 &&
                            (!variantOptions.hasRealSizes || !selectedSize || matchesVariantTerm(v.size, selectedSize))
                          );
                          const isPhysicalOnly = !isAvailable && selectedVariants.some((v) =>
                            matchesVariantTerm(v.color, color) && v.stock > 0 &&
                            (!variantOptions.hasRealSizes || !selectedSize || matchesVariantTerm(v.size, selectedSize))
                          );
                          return (
                            <button
                              key={color}
                              type="button"
                              aria-pressed={selectedColor === color}
                              onClick={() => setSelectedColor(color)}
                              disabled={!isAvailable}
                              title={isPhysicalOnly ? "Disponível apenas na loja física" : undefined}
                              className={"px-5 py-2 rounded-full border text-sm font-medium transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-catalog-gold " + (
                                selectedColor === color
                                  ? 'border-catalog-gold bg-catalog-gold/20 text-catalog-text'
                                  : !isAvailable
                                    ? 'border-neutral-900 bg-neutral-950 text-neutral-600 cursor-not-allowed opacity-50'
                                    : 'border-catalog-gold/30 bg-transparent text-catalog-muted hover:border-catalog-gold/70 hover:text-catalog-text'
                              )}
                            >
                              {color}
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </div>
              )}

              <div className="pt-4 flex flex-col gap-1.5 border-b border-catalog-gold/30 pb-6">
                <span className="text-xs uppercase tracking-widest text-catalog-muted font-mono font-bold">
                  {selectedProduct.pixPrice && selectedProduct.pixPrice < selectedProduct.price ? 'Condição 2 — cartão de crédito' : 'Preço'}
                </span>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <span className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold text-catalog-text drop-shadow-md whitespace-nowrap">
                    {catalogCurrency.format(selectedProduct.price)}
                  </span>
                  <div className="flex items-center gap-2 text-catalog-gold">
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
                    <span className="font-bold text-lg">5.0 <span className="text-catalog-muted font-normal text-sm">(Novo)</span></span>
                  </div>
                </div>
                {selectedProduct.pixPrice && selectedProduct.pixPrice < selectedProduct.price && <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="text-sm sm:text-base font-semibold text-slate-300">Condição 1 — PIX e boleto:</span>
                  <span className="text-xl sm:text-2xl font-extrabold text-emerald-400">
                    {catalogCurrency.format(selectedProduct.pixPrice ?? selectedProduct.price)}
                  </span>
                  {selectedProduct.pixPrice && selectedProduct.price > selectedProduct.pixPrice && (
                    <span className="text-xs font-bold text-emerald-300 bg-emerald-500/20 border border-emerald-500/30 px-2.5 py-0.5 rounded-full">
                      Economia de {catalogCurrency.format(selectedProduct.price - selectedProduct.pixPrice)}
                    </span>
                  )}
                </div>}
              </div>

              <div className="pt-4">
                <button 
                  onClick={handleBuy}
                  disabled={isAddingToCart}
                  className="btn-shimmer px-8 py-4 rounded-full bg-catalog-gold text-[#0F172A] font-bold text-sm tracking-widest uppercase hover:opacity-90 transition-all flex items-center justify-center gap-3 w-full sm:w-auto shadow-md cursor-pointer"
                  aria-label="Comprar Agora"
                >
                  <Icons.ShoppingBag className="w-5 h-5" />
                  <span>{isAddingToCart ? 'Adicionando...' : 'Finalizar Compra'}</span>
                </button>
              </div>

              {selectedSummary.isExclusivePhysical && (
                <div className="space-y-4 pt-2">
                  <div className="p-4 rounded-2xl border border-amber-400/50 bg-amber-400/10 text-amber-300 text-sm font-medium flex items-center gap-3">
                    <span className="text-2xl">🏪</span>
                    <div>
                      <p className="font-bold text-base text-amber-200">Disponível exclusivamente na Loja Física</p>
                      <p className="text-xs text-catalog-muted mt-0.5">A última unidade deste item está reservada no balcão presencial para pronta entrega.</p>
                    </div>
                  </div>
                  {lojaInfo?.whatsappNumber && (
                    <a
                      href={`https://wa.me/${lojaInfo.whatsappNumber.replace(/\D/g, '')}?text=${encodeURIComponent(`Olá! Gostaria de consultar a disponibilidade presencial do produto "${selectedProduct.name}" na loja física.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full border border-catalog-gold/50 bg-catalog-gold/15 text-catalog-gold hover:bg-catalog-gold/25 transition-all text-xs uppercase tracking-widest font-mono font-bold"
                    >
                      <span>Consultar no WhatsApp da Loja</span>
                    </a>
                  )}
                </div>
              )}

              {/* Calculadora de Frete no Perfil do Produto (100% Deslogado) */}
              <div className="pt-2">
                <ProductFreightCalculator
                  key={selectedProduct.id + ':' + (resolveCatalogVariant(selectedVariants, selectedSize, selectedColor, selectedBuffer)?.id ?? 'selection-pending')}
                  productId={selectedProduct.id}
                  variantId={resolveCatalogVariant(selectedVariants, selectedSize, selectedColor, selectedBuffer)?.id}
                  price={selectedProduct.price}
                  lojaID={selectedProduct.lojaID}
                  shippingMode={selectedProduct.shippingMode}
                />
              </div>
            </div>
          </div>

        </div>
      </div>
    );
  }

  // --- HOMEPAGE VIEW ---

  return (
    <div className="min-h-screen bg-catalog-bg text-catalog-text overflow-x-hidden selection:bg-catalog-gold/30">
      
      {/* Hero Carousel: Painéis com arte dos produtos/marcas e navegação segura */}
      <HeroCarousel
        slides={resolvedHeroSlides}
        products={initialProducts}
        lojaInfo={lojaInfo}
        onSelectProduct={openProduct}
        onBuyProduct={(prod) => {
          void handleBuy({ stopPropagation: () => {} } as any, prod);
        }}
        onFilterCatalog={(filter: HeroCatalogFilterTarget) => {
          if (filter.brandSlug) {
            setSelectedBrand(filter.brandSlug);
          }
          if (filter.tagSlug) {
            handleToggleTag(filter.tagSlug);
          }
        }}
      />

      {/* Product List Showcase */}
      <section id="catalogo" ref={catalogSectionRef} className="py-10 md:py-16 bg-catalog-bg relative z-20">
        {/* Carrossel Minimalista de Marcas Soltas no Topo (5 Marcas Simultâneas) */}
        <BrandMinimalistCarousel
          brands={brandsWithCounts}
          selectedBrand={selectedBrand}
          onSelectBrand={setSelectedBrand}
        />

        {/* Container Amplo: Alinhado Centralizado com o Eixo Ótico da Loja */}
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-10 mt-8 md:mt-12">
          {CATALOG_LAYOUT_MODE === "drawer" ? (
            <div className="w-full">
              {/* Toolbar Superior: Filtros, Chips Ativos, Busca e Contagem */}
              <CatalogToolbar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedBrand={selectedBrand}
                onSelectBrand={setSelectedBrand}
                selectedPriceRange={selectedPriceRange}
                onSelectPriceRange={setSelectedPriceRange}
                selectedTags={selectedTags}
                onToggleTag={handleToggleTag}
                onClearAll={handleClearAllFilters}
                onOpenDrawer={() => setIsCatalogDrawerOpen(true)}
                totalProductsCount={totalCount}
                filteredProductsCount={filteredCount}
                brands={brandsWithCounts}
              />

              {/* Gaveta Lateral Off-Canvas Flutuante (Desktop e Mobile) */}
              <CatalogDrawer
                isOpen={isCatalogDrawerOpen}
                onClose={() => setIsCatalogDrawerOpen(false)}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedBrand={selectedBrand}
                onSelectBrand={setSelectedBrand}
                selectedPriceRange={selectedPriceRange}
                onSelectPriceRange={setSelectedPriceRange}
                selectedTags={selectedTags}
                onToggleTag={handleToggleTag}
                onClearAll={handleClearAllFilters}
                brands={brandsWithCounts}
                totalProductsCount={totalCount}
                filteredProductsCount={filteredCount}
              />

              {/* Grid 100% Centralizado e Alinhado com a Dobra de Apresentação */}
              <div className="w-full">
                {filteredProducts.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-4 gap-6 md:gap-7">
                      {paginatedProducts.map((prod, index) => {
                        const summary = getProductStockSummary(prod);
                        return (
                        <div 
                          key={prod.id}  
                          onClick={() => openProduct(prod)}
                          className="bg-catalog-card border border-catalog-gold/45 rounded-2xl p-5 flex flex-col justify-between min-h-[530px] h-[530px] hover:border-catalog-gold/70 transition-all duration-300 cursor-pointer group animate-in shadow-sm"
                          style={{ animationDelay: `${(index % 8) * 0.05}s` }}
                        >
                          <div className="h-60 mb-5 p-5 bg-white rounded-xl flex items-center justify-center relative overflow-hidden transition-all duration-300">
                            <img 
                              src={getOptimizedImageUrl(prod.imageUrl, 400, 400)} 
                              alt={prod.name} 
                              className="max-h-full object-contain group-hover:scale-[1.05] transition-transform duration-500" 
                            />
                          </div>
                          
                          <div className="flex flex-col flex-1 justify-end relative">
                            <div className="flex items-center gap-2 mb-3 flex-wrap">
                              {summary.isExclusivePhysical ? (
                                <span className="text-xs text-amber-400 uppercase tracking-[0.15em] font-mono font-bold border border-amber-400/40 bg-amber-400/10 inline-block w-fit whitespace-nowrap px-2.5 py-1 rounded">
                                  Exclusivo Loja Física
                                </span>
                              ) : summary.isOutOfStock ? (
                                <span className="text-xs text-neutral-400 uppercase tracking-[0.2em] font-mono font-bold border border-neutral-700 bg-neutral-900 inline-block w-min whitespace-nowrap px-2.5 py-1 rounded">
                                  Esgotado
                                </span>
                              ) : (
                                <span className="text-xs text-catalog-gold uppercase tracking-[0.2em] font-mono font-bold border border-catalog-gold/45 bg-transparent inline-block w-min whitespace-nowrap px-2.5 py-1 rounded">
                                  Produto
                                </span>
                              )}
                            </div>
                            <h4 className="text-catalog-text font-medium text-sm sm:text-base leading-snug line-clamp-2 mb-4 group-hover:text-white transition-colors uppercase break-words [overflow-wrap:anywhere]">
                              <button type="button" aria-label={`Ver detalhes de ${prod.name}`} onClick={(event) => { event.stopPropagation(); openProduct(prod); }} className="text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-catalog-gold">{formatProductTitle(prod.name)}</button>
                            </h4>
                            
                            <div className="flex flex-col mt-auto pt-4 border-t border-catalog-gold/30">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <span className="text-xs uppercase tracking-wider text-catalog-muted font-mono font-medium block">
                                    {prod.pixPrice && prod.pixPrice < prod.price ? 'Condição 2 — cartão' : 'Preço'}
                                  </span>
                                  <span className="text-2xl sm:text-3xl font-bold text-catalog-text tracking-tight">
                                    {catalogCurrency.format(prod.price)}
                                  </span>
                                </div>
                                <button 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleBuy(e, prod);
                                  }}
                                  className="w-12 h-12 rounded-full border border-catalog-gold/45 bg-transparent hover:bg-catalog-gold/15 flex items-center justify-center text-catalog-gold transition-colors shadow-sm shrink-0 cursor-pointer"
                                  title={summary.isExclusivePhysical ? "Disponível na Loja Física" : "Adicionar ao Carrinho"}
                                >
                                  {summary.isExclusivePhysical ? (
                                    <span className="text-base" role="img" aria-label="Loja Física">🏪</span>
                                  ) : (
                                    <Icons.ShoppingBag className="w-5 h-5 group-hover:scale-110 transition-transform" />
                                  )}
                                </button>
                              </div>
                              {prod.pixPrice && prod.pixPrice < prod.price && <span className="text-xs sm:text-sm font-semibold text-emerald-400 mt-1">
                                {catalogCurrency.format(prod.pixPrice)} no PIX e boleto
                              </span>}
                            </div>
                          </div>
                        </div>
                      );})}
                    </div>

                    {/* Componente Visual de Paginação Dark & Gold (100% Centralizado) */}
                    <CatalogPagination
                      currentPage={currentPage}
                      totalPages={totalPages}
                      totalItems={filteredCount}
                      pageSize={pageSize}
                      startIndex={startIndex}
                      endIndex={endIndex}
                      onPageChange={handlePageChange}
                      className="mt-10 md:mt-14"
                    />
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 px-6 text-center animate-in fade-in zoom-in duration-500 bg-[#0B111E]/30 border border-catalog-gold/20 rounded-2xl">
                    <div className="w-20 h-20 mb-5 rounded-full bg-catalog-card flex items-center justify-center border border-catalog-gold/30 shadow-inner">
                      <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-catalog-muted">
                        <circle cx="11" cy="11" r="8"></circle>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                      </svg>
                    </div>
                    <h4 className="text-xl font-semibold text-catalog-text mb-2">Nenhum produto encontrado</h4>
                    <p className="text-catalog-muted max-w-md mx-auto leading-relaxed text-sm">
                      Não encontramos nenhum produto que corresponda aos filtros ou termos pesquisados.
                      Tente selecionar outra marca, remover algumas etiquetas ou faixas de preço.
                    </p>
                    <button 
                      onClick={handleClearAllFilters}
                      className="mt-6 px-7 py-2.5 rounded-full border border-catalog-gold/45 text-catalog-text hover:bg-catalog-gold/10 hover:border-catalog-gold transition-all shadow-sm text-sm font-mono"
                    >
                      Limpar Todos os Filtros
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Modo Clássico com Sidebar Lateral (100% Preservado para Reversão) */
            <div className="flex flex-col lg:flex-row gap-8 xl:gap-12 items-start">
              {/* Filtros Livres e Barra de Pesquisa na Lateral Esquerda */}
              <CatalogFreeSidebar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedBrand={selectedBrand}
                onSelectBrand={setSelectedBrand}
                selectedTags={selectedTags}
                onToggleTag={handleToggleTag}
                selectedPriceRange={selectedPriceRange}
                onSelectPriceRange={setSelectedPriceRange}
                onClearAll={handleClearAllFilters}
                brands={brandsWithCounts}
                totalProductsCount={totalCount}
                filteredProductsCount={filteredCount}
              />

              {/* Grid de Produtos: 4 Colunas Horizontais no Desktop sem Apertar os Cards (12 por Página) */}
              <div className="flex-1 w-full min-w-0">
                {filteredProducts.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-4 gap-6 md:gap-7">
                      {paginatedProducts.map((prod, index) => {
                        const summary = getProductStockSummary(prod);
                        return (
                        <div 
                          key={prod.id}  
                          onClick={() => openProduct(prod)}
                          className="bg-catalog-card border border-catalog-gold/45 rounded-2xl p-5 flex flex-col justify-between min-h-[530px] h-[530px] hover:border-catalog-gold/70 transition-all duration-300 cursor-pointer group animate-in shadow-sm"
                          style={{ animationDelay: `${(index % 8) * 0.05}s` }}
                        >
                          <div className="h-60 mb-5 p-5 bg-white rounded-xl flex items-center justify-center relative overflow-hidden transition-all duration-300">
                            <img 
                              src={getOptimizedImageUrl(prod.imageUrl, 400, 400)} 
                              alt={prod.name} 
                              className="max-h-full object-contain group-hover:scale-[1.05] transition-transform duration-500" 
                            />
                          </div>
                          
                          <div className="flex flex-col flex-1 justify-end relative">
                            <div className="flex items-center gap-2 mb-3 flex-wrap">
                              {summary.isExclusivePhysical ? (
                                <span className="text-xs text-amber-400 uppercase tracking-[0.15em] font-mono font-bold border border-amber-400/40 bg-amber-400/10 inline-block w-fit whitespace-nowrap px-2.5 py-1 rounded">
                                  Exclusivo Loja Física
                                </span>
                              ) : summary.isOutOfStock ? (
                                <span className="text-xs text-neutral-400 uppercase tracking-[0.2em] font-mono font-bold border border-neutral-700 bg-neutral-900 inline-block w-min whitespace-nowrap px-2.5 py-1 rounded">
                                  Esgotado
                                </span>
                              ) : (
                                <span className="text-xs text-catalog-gold uppercase tracking-[0.2em] font-mono font-bold border border-catalog-gold/45 bg-transparent inline-block w-min whitespace-nowrap px-2.5 py-1 rounded">
                                  Produto
                                </span>
                              )}
                            </div>
                            <h4 className="text-catalog-text font-medium text-sm sm:text-base leading-snug line-clamp-2 mb-4 group-hover:text-white transition-colors uppercase break-words [overflow-wrap:anywhere]">
                              <button type="button" aria-label={`Ver detalhes de ${prod.name}`} onClick={(event) => { event.stopPropagation(); openProduct(prod); }} className="text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-catalog-gold">{formatProductTitle(prod.name)}</button>
                            </h4>
                            
                            <div className="flex flex-col mt-auto pt-4 border-t border-catalog-gold/30">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <span className="text-xs uppercase tracking-wider text-catalog-muted font-mono font-medium block">
                                    {prod.pixPrice && prod.pixPrice < prod.price ? 'Condição 2 — cartão' : 'Preço'}
                                  </span>
                                  <span className="text-2xl sm:text-3xl font-bold text-catalog-text tracking-tight">
                                    {catalogCurrency.format(prod.price)}
                                  </span>
                                </div>
                                <button 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleBuy(e, prod);
                                  }}
                                  className="w-12 h-12 rounded-full border border-catalog-gold/45 bg-transparent hover:bg-catalog-gold/15 flex items-center justify-center text-catalog-gold transition-colors shadow-sm shrink-0 cursor-pointer"
                                  title={summary.isExclusivePhysical ? "Disponível na Loja Física" : "Adicionar ao Carrinho"}
                                >
                                  {summary.isExclusivePhysical ? (
                                    <span className="text-base" role="img" aria-label="Loja Física">🏪</span>
                                  ) : (
                                    <Icons.ShoppingBag className="w-5 h-5 group-hover:scale-110 transition-transform" />
                                  )}
                                </button>
                              </div>
                              {prod.pixPrice && prod.pixPrice < prod.price && <span className="text-xs sm:text-sm font-semibold text-emerald-400 mt-1">
                                {catalogCurrency.format(prod.pixPrice)} no PIX e boleto
                              </span>}
                            </div>
                          </div>
                        </div>
                      );})}
                    </div>

                    {/* Componente Visual de Paginação Dark & Gold */}
                    <CatalogPagination
                      currentPage={currentPage}
                      totalPages={totalPages}
                      totalItems={filteredCount}
                      pageSize={pageSize}
                      startIndex={startIndex}
                      endIndex={endIndex}
                      onPageChange={handlePageChange}
                      className="mt-10 md:mt-14"
                    />
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 px-6 text-center animate-in fade-in zoom-in duration-500 bg-[#0B111E]/30 border border-catalog-gold/20 rounded-2xl">
                    <div className="w-20 h-20 mb-5 rounded-full bg-catalog-card flex items-center justify-center border border-catalog-gold/30 shadow-inner">
                      <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-catalog-muted">
                        <circle cx="11" cy="11" r="8"></circle>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                      </svg>
                    </div>
                    <h4 className="text-xl font-semibold text-catalog-text mb-2">Nenhum produto encontrado</h4>
                    <p className="text-catalog-muted max-w-md mx-auto leading-relaxed text-sm">
                      Não encontramos nenhum produto que corresponda aos filtros ou termos pesquisados.
                      Tente selecionar outra marca, remover algumas etiquetas ou faixas de preço.
                    </p>
                    <button 
                      onClick={handleClearAllFilters}
                      className="mt-6 px-7 py-2.5 rounded-full border border-catalog-gold/45 text-catalog-text hover:bg-catalog-gold/10 hover:border-catalog-gold transition-all shadow-sm text-sm font-mono"
                    >
                      Limpar Todos os Filtros
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Dobra de Apresentação da Loja com Vídeo Cinematográfico */}
      <StorePresentationSection lojaName={lojaInfo?.name || "Continental"} />

      {/* Dobra de Localização da Loja Física com Google Maps */}
      <StoreLocationSection lojaName={lojaInfo?.name || "Continental"} />

      {/* Rodapé Corporativo de Alto Padrão (Design System Continental) */}
      <Footer />
    </div>
  );
}
