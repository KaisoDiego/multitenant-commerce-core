import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can, CAPABILITIES, type Capability, capabilitiesOf, MEMBERSHIP_ROLES, requiresConfirmedIdentity } from "../src/index.js";

/** Qué capacidades del código cubren cada fila de ENT-006 §4.3. `undefined`: sin capacidad, ningún rol puede. */
const COVERS: Record<string, readonly Capability[] | undefined> = {
  "Consultar catálogo, clientes y pedidos": ["commerce.view"],
  "Crear y modificar productos, categorías y variantes": ["products.manage"],
  "Activar, desactivar y publicar productos": ["products.publish"],
  "Ajustar inventario": ["inventory.adjust"],
  "Gestionar clientes y direcciones": ["customers.manage"],
  "Anonimizar clientes": ["customers.anonymize"],
  "Consultar conversaciones": ["conversations.view"],
  "Aceptar o rechazar pedidos pendientes": ["orders.decide"],
  "Modificar o cancelar pedidos": ["orders.modify"],
  "Actualizar preparación y cumplimiento": ["orders.fulfil"],
  "Gestionar integraciones y credenciales": ["integrations.manage"],
  "Gestionar miembros y roles": ["members.view", "members.manage"],
  "Consultar auditoría del comercio": ["audit.view"],
  "Modificar configuración general del comercio": ["tenant.configure"],
  "Eliminar o cerrar el tenant mediante API ordinaria": undefined,
};
/** Sin fila en ENT-006: los datos básicos del comercio, para cualquier miembro. */
const ADDED: readonly Capability[] = ["tenant.view"];

function matrix(): { name: string; allowed: boolean[] }[] {
  const text = readFileSync("docs/architecture/source/ENT-006.md", "utf8");
  const section = text.slice(text.indexOf("### 4.3. Roles"), text.indexOf("Reglas complementarias"));
  return [...section.matchAll(/^\| ([^|]+?) \| (Sí|No) \| (Sí|No) \| (Sí|No) \|\r?$/gm)].map((m) => ({ name: m[1] ?? "", allowed: [m[2] === "Sí", m[3] === "Sí", m[4] === "Sí"] }));
}

describe("B6-01 matriz de permisos", () => {
  it("cada fila de ENT-006 §4.3, con cada rol", () => {
    const rows = matrix();
    expect(rows.map((r) => r.name)).toEqual(Object.keys(COVERS));
    for (const { name, allowed } of rows) {
      const capabilities = COVERS[name];
      if (capabilities === undefined) expect(allowed, name).toEqual([false, false, false]);
      for (const c of capabilities ?? []) expect(MEMBERSHIP_ROLES.map((r) => can(r, c)), name).toEqual(allowed);
    }
  });

  it("ninguna capacidad fuera de la matriz, salvo las añadidas a la vista", () => {
    expect([...Object.values(COVERS).flatMap((c) => c ?? []), ...ADDED].toSorted()).toEqual(CAPABILITIES.toSorted());
    expect(capabilitiesOf("owner").toSorted()).toEqual(CAPABILITIES.toSorted());
    expect(CAPABILITIES.filter(requiresConfirmedIdentity)).toEqual(["members.manage"]);
  });
});
