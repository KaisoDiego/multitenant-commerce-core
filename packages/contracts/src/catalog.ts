import { z } from "zod";

/** Contratos del catálogo privado (diseño F1-B7, §8). Estrictos: un campo desconocido es un error (ENT-006 D42). */

export const CategoryParamsSchema = z.strictObject({ tenant: z.uuid(), category: z.uuid() });
export const ProductParamsSchema = z.strictObject({ tenant: z.uuid(), product: z.uuid() });
export const VariantParamsSchema = z.strictObject({ tenant: z.uuid(), product: z.uuid(), variant: z.uuid() });

export const CatalogStatusSchema = z.enum(["active", "inactive"]);
export const SaleModeSchema = z.enum(["direct", "variants"]);
/** Lista cerrada (decisión 4). Se amplía por migración. */
export const UnitSchema = z.enum(["unit", "kg", "g", "l", "ml"]);

/** Decimal como texto, nunca como número de coma flotante. Los decimales que admite la moneda los decide la base (§3.4). */
const Decimal = z.string().regex(/^\d{1,10}(\.\d{1,4})?$/);
/** 1 a 64 caracteres ASCII, sin espacios (decisión 4). */
const Sku = z.string().regex(/^[A-Za-z0-9._/-]{1,64}$/);
/** La base normaliza los espacios internos; aquí solo el borde y la longitud. */
const name = (max: number) => z.string().trim().min(1).max(max);
const description = (max: number) => z.string().trim().min(1).max(max).nullable();
const atLeastOne = (change: object) => Object.values(change).some((v) => v !== undefined);

const QuantityRules = { unit: UnitSchema, quantity_scale: z.number().int().min(0).max(3), quantity_step: Decimal, price: Decimal };

export const CreateCategoryRequestSchema = z.strictObject({
  name: name(120), description: description(1000).optional(), display_order: z.number().int().min(0).max(100_000).optional(),
});
export const UpdateCategoryRequestSchema = z.strictObject({
  name: name(120).optional(), description: description(1000).optional(), display_order: z.number().int().min(0).max(100_000).optional(),
}).refine(atLeastOne);

/** Directo: precio, unidad y reglas obligatorios. Con variantes: ninguno, y sin SKU. */
export const CreateProductRequestSchema = z.discriminatedUnion("sale_mode", [
  z.strictObject({
    sale_mode: z.literal("direct"), category_id: z.uuid().nullable().optional(), name: name(200), description: description(2000).optional(),
    ...QuantityRules, sku: Sku.nullable().optional(),
  }),
  z.strictObject({ sale_mode: z.literal("variants"), category_id: z.uuid().nullable().optional(), name: name(200), description: description(2000).optional() }),
]);
/** `sale_mode` solo se admite para comprobarlo: si no coincide con la guardada, 409 (§3.2). */
export const UpdateProductRequestSchema = z.strictObject({
  sale_mode: SaleModeSchema.optional(), category_id: z.uuid().nullable().optional(), name: name(200).optional(), description: description(2000).optional(),
  unit: UnitSchema.optional(), quantity_scale: QuantityRules.quantity_scale.optional(), quantity_step: Decimal.optional(), price: Decimal.optional(),
  sku: Sku.nullable().optional(),
}).refine(atLeastOne);

export const CreateVariantRequestSchema = z.strictObject({ name: name(120), ...QuantityRules, sku: Sku.nullable().optional() });
export const UpdateVariantRequestSchema = z.strictObject({
  name: name(120).optional(), unit: UnitSchema.optional(), quantity_scale: QuantityRules.quantity_scale.optional(), quantity_step: Decimal.optional(),
  price: Decimal.optional(), sku: Sku.nullable().optional(),
}).refine(atLeastOne);

export const VisibilityRequestSchema = z.strictObject({ is_public: z.boolean() });

const StatusFilter = z.strictObject({ status: CatalogStatusSchema.optional() });
export const CategoryListQuerySchema = StatusFilter;
export const VariantListQuerySchema = StatusFilter;
export const ProductListQuerySchema = z.strictObject({
  cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
  category_id: z.uuid().optional(), status: CatalogStatusSchema.optional(), published: z.enum(["true", "false"]).optional(),
  sale_mode: SaleModeSchema.optional(), q: z.string().trim().min(1).max(100).optional(),
});

export const CategorySchema = z.strictObject({
  id: z.uuid(), name: z.string(), description: z.string().nullable(), display_order: z.number().int(), status: CatalogStatusSchema,
  version: z.number().int(), created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
});
export type CategoryResponse = z.infer<typeof CategorySchema>;
export const CategoryListResponseSchema = z.strictObject({ categories: z.array(CategorySchema) });
export type CategoryListResponse = z.infer<typeof CategoryListResponseSchema>;

export const VariantSchema = z.strictObject({
  id: z.uuid(), product_id: z.uuid(), name: z.string(), unit: UnitSchema, quantity_scale: z.number().int(), quantity_step: z.string(),
  price: z.string(), currency: z.string(), sku: z.string().nullable(), status: CatalogStatusSchema, version: z.number().int(),
  created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
});
export type VariantResponse = z.infer<typeof VariantSchema>;
export const VariantListResponseSchema = z.strictObject({ variants: z.array(VariantSchema) });
export type VariantListResponse = z.infer<typeof VariantListResponseSchema>;

export const ProductSchema = z.strictObject({
  id: z.uuid(), category_id: z.uuid().nullable(), name: z.string(), description: z.string().nullable(), sale_mode: SaleModeSchema,
  unit: UnitSchema.nullable(), quantity_scale: z.number().int().nullable(), quantity_step: z.string().nullable(), price: z.string().nullable(),
  currency: z.string(), sku: z.string().nullable(), status: CatalogStatusSchema, is_published: z.boolean(), version: z.number().int(),
  created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
});
export type ProductResponse = z.infer<typeof ProductSchema>;
/** Un producto con sus variantes. */
export const ProductDetailSchema = ProductSchema.extend({ variants: z.array(VariantSchema) });
export type ProductDetailResponse = z.infer<typeof ProductDetailSchema>;
export const ProductListResponseSchema = z.strictObject({ products: z.array(ProductSchema), next_cursor: z.string().nullable() });
export type ProductListResponse = z.infer<typeof ProductListResponseSchema>;
