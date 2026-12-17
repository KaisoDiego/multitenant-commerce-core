import {
  CategoryListQuerySchema, type CategoryListResponse, CategoryParamsSchema, type CategoryResponse, CreateCategoryRequestSchema, CreateProductRequestSchema,
  CreateVariantRequestSchema, EmptyRequestSchema, type ProductDetailResponse, ProductListQuerySchema, type ProductListResponse, ProductParamsSchema,
  type ProductResponse, TenantParamsSchema, UpdateCategoryRequestSchema, UpdateProductRequestSchema, UpdateVariantRequestSchema, VariantListQuerySchema,
  type VariantListResponse, VariantParamsSchema, type VariantResponse,
} from "@saas/contracts";
import type { Catalog, CatalogStatus, Category, Product, Variant } from "@saas/db";
import { expectedVersion, parseInput, tenantAccess, versioned } from "@saas/http";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { API_PREFIX, type Identity } from "./identity.js";

/** Catálogo privado (diseño F1-B7, §8). Ninguna ruta decide permisos: cada operación exige su capacidad. */

const path = (rest: string) => `${API_PREFIX}/tenants/:tenant${rest}`;
const iso = (d: Date) => d.toISOString();

const categoryResponse = (c: Category): CategoryResponse => ({
  id: c.id, name: c.name, description: c.description, display_order: c.displayOrder, status: c.status, version: c.version,
  created_at: iso(c.createdAt), updated_at: iso(c.updatedAt),
});
const productResponse = (p: Product): ProductResponse => ({
  id: p.id, category_id: p.categoryId, name: p.name, description: p.description, sale_mode: p.saleMode, unit: p.unit, quantity_scale: p.quantityScale,
  quantity_step: p.quantityStep, price: p.price, currency: p.currency, sku: p.sku, status: p.status, is_published: p.isPublished, version: p.version,
  created_at: iso(p.createdAt), updated_at: iso(p.updatedAt),
});
const variantResponse = (v: Variant): VariantResponse => ({
  id: v.id, product_id: v.productId, name: v.name, unit: v.unit, quantity_scale: v.quantityScale, quantity_step: v.quantityStep, price: v.price,
  currency: v.currency, sku: v.sku, status: v.status, version: v.version, created_at: iso(v.createdAt), updated_at: iso(v.updatedAt),
});

/** Sin cuerpo: las operaciones de estado no reciben datos. */
const emptyBody = (request: FastifyRequest) => parseInput(EmptyRequestSchema, request.body ?? undefined);

const STATES = { activate: "active", deactivate: "inactive" } as const satisfies Record<string, CatalogStatus>;
const PUBLICATION = { publish: true, unpublish: false } as const;

export function registerCatalogRoutes(app: FastifyInstance, { auth, catalog }: Pick<Identity, "auth"> & { catalog: Catalog }): void {
  const accessTo = tenantAccess(auth);

  // ─────────────── Categorías ───────────────
  app.get(path("/categories"), async (request, reply): Promise<CategoryListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const filter = parseInput(CategoryListQuerySchema, request.query);
    return { categories: (await catalog.categories(await accessTo(request, reply, tenant), filter)).map(categoryResponse) };
  });
  app.post(path("/categories"), async (request, reply): Promise<CategoryResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { name, description, display_order } = parseInput(CreateCategoryRequestSchema, request.body);
    const created = await catalog.createCategory(access, { name, description, displayOrder: display_order });
    reply.code(201);
    return versioned(reply, categoryResponse(created));
  });
  app.get(path("/categories/:category"), async (request, reply): Promise<CategoryResponse> => {
    const { tenant, category } = parseInput(CategoryParamsSchema, request.params);
    return versioned(reply, categoryResponse(await catalog.category(await accessTo(request, reply, tenant), category)));
  });
  app.patch(path("/categories/:category"), async (request, reply): Promise<CategoryResponse> => {
    const { tenant, category } = parseInput(CategoryParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { name, description, display_order } = parseInput(UpdateCategoryRequestSchema, request.body);
    const version = expectedVersion(request);
    return versioned(reply, categoryResponse(await catalog.updateCategory(access, category, { name, description, displayOrder: display_order }, version)));
  });
  for (const [action, status] of Object.entries(STATES)) {
    app.post(path(`/categories/:category/${action}`), async (request, reply): Promise<CategoryResponse> => {
      const { tenant, category } = parseInput(CategoryParamsSchema, request.params);
      const access = await accessTo(request, reply, tenant);
      emptyBody(request);
      return versioned(reply, categoryResponse(await catalog.setCategoryState(access, category, status, expectedVersion(request))));
    });
  }

  // ─────────────── Productos ───────────────
  app.get(path("/products"), async (request, reply): Promise<ProductListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const q = parseInput(ProductListQuerySchema, request.query);
    const { products, nextCursor } = await catalog.products(access, {
      cursor: q.cursor, limit: q.limit, categoryId: q.category_id, status: q.status, saleMode: q.sale_mode, text: q.q,
      published: q.published === undefined ? undefined : q.published === "true",
    });
    return { products: products.map(productResponse), next_cursor: nextCursor };
  });
  app.post(path("/products"), async (request, reply): Promise<ProductResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const input = parseInput(CreateProductRequestSchema, request.body);
    const common = { categoryId: input.category_id, name: input.name, description: input.description };
    const created = await catalog.createProduct(access, input.sale_mode === "direct"
      ? { ...common, saleMode: "direct", unit: input.unit, quantityScale: input.quantity_scale, quantityStep: input.quantity_step, price: input.price, sku: input.sku }
      : { ...common, saleMode: "variants" });
    reply.code(201);
    return versioned(reply, productResponse(created));
  });
  app.get(path("/products/:product"), async (request, reply): Promise<ProductDetailResponse> => {
    const { tenant, product } = parseInput(ProductParamsSchema, request.params);
    const found = await catalog.product(await accessTo(request, reply, tenant), product);
    return versioned(reply, { ...productResponse(found), variants: found.variants.map(variantResponse) });
  });
  app.patch(path("/products/:product"), async (request, reply): Promise<ProductResponse> => {
    const { tenant, product } = parseInput(ProductParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const c = parseInput(UpdateProductRequestSchema, request.body);
    const version = expectedVersion(request);
    const changed = await catalog.updateProduct(access, product, {
      saleMode: c.sale_mode, categoryId: c.category_id, name: c.name, description: c.description, unit: c.unit, quantityScale: c.quantity_scale,
      quantityStep: c.quantity_step, price: c.price, sku: c.sku,
    }, version);
    return versioned(reply, productResponse(changed));
  });
  for (const [action, status] of Object.entries(STATES)) {
    app.post(path(`/products/:product/${action}`), async (request, reply): Promise<ProductResponse> => {
      const { tenant, product } = parseInput(ProductParamsSchema, request.params);
      const access = await accessTo(request, reply, tenant);
      emptyBody(request);
      return versioned(reply, productResponse(await catalog.setProductState(access, product, status, expectedVersion(request))));
    });
  }
  for (const [action, published] of Object.entries(PUBLICATION)) {
    app.post(path(`/products/:product/${action}`), async (request, reply): Promise<ProductResponse> => {
      const { tenant, product } = parseInput(ProductParamsSchema, request.params);
      const access = await accessTo(request, reply, tenant);
      emptyBody(request);
      return versioned(reply, productResponse(await catalog.setProductPublication(access, product, published, expectedVersion(request))));
    });
  }

  // ─────────────── Variantes ───────────────
  app.get(path("/products/:product/variants"), async (request, reply): Promise<VariantListResponse> => {
    const { tenant, product } = parseInput(ProductParamsSchema, request.params);
    const filter = parseInput(VariantListQuerySchema, request.query);
    return { variants: (await catalog.variants(await accessTo(request, reply, tenant), product, filter)).map(variantResponse) };
  });
  app.post(path("/products/:product/variants"), async (request, reply): Promise<VariantResponse> => {
    const { tenant, product } = parseInput(ProductParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const v = parseInput(CreateVariantRequestSchema, request.body);
    const created = await catalog.createVariant(access, product, {
      name: v.name, unit: v.unit, quantityScale: v.quantity_scale, quantityStep: v.quantity_step, price: v.price, sku: v.sku,
    });
    reply.code(201);
    return versioned(reply, variantResponse(created));
  });
  app.get(path("/products/:product/variants/:variant"), async (request, reply): Promise<VariantResponse> => {
    const { tenant, product, variant } = parseInput(VariantParamsSchema, request.params);
    return versioned(reply, variantResponse(await catalog.variant(await accessTo(request, reply, tenant), product, variant)));
  });
  app.patch(path("/products/:product/variants/:variant"), async (request, reply): Promise<VariantResponse> => {
    const { tenant, product, variant } = parseInput(VariantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const c = parseInput(UpdateVariantRequestSchema, request.body);
    const version = expectedVersion(request);
    const changed = await catalog.updateVariant(access, product, variant, {
      name: c.name, unit: c.unit, quantityScale: c.quantity_scale, quantityStep: c.quantity_step, price: c.price, sku: c.sku,
    }, version);
    return versioned(reply, variantResponse(changed));
  });
  for (const [action, status] of Object.entries(STATES)) {
    app.post(path(`/products/:product/variants/:variant/${action}`), async (request, reply): Promise<VariantResponse> => {
      const { tenant, product, variant } = parseInput(VariantParamsSchema, request.params);
      const access = await accessTo(request, reply, tenant);
      emptyBody(request);
      return versioned(reply, variantResponse(await catalog.setVariantState(access, product, variant, status, expectedVersion(request))));
    });
  }
}
