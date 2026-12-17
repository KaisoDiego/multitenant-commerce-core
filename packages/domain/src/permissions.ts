export const MEMBERSHIP_ROLES = ["owner", "admin", "operator"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

interface Rule {
  roles: readonly MembershipRole[];
  /** Toma los bloqueos de F1-B6 §2.1 y se comprueba otra vez dentro de la operación. */
  sensitive?: true;
  /** Exige haber confirmado la identidad en esta sesión hace menos de diez minutos (§2.2). */
  confirmIdentity?: true;
}

const EVERYONE = MEMBERSHIP_ROLES;
const MANAGERS = ["owner", "admin"] as const;
const OWNER = ["owner"] as const;

/**
 * Matriz de ENT-006 §4.3, en un solo lugar. Las reglas sobre el estado de cada recurso van aparte.
 * Cerrar o eliminar el comercio no tiene capacidad: ningún rol puede.
 */
const RULES = {
  /** Datos básicos del comercio: basta con ser miembro. */
  "tenant.view": { roles: EVERYONE },
  "tenant.configure": { roles: MANAGERS, sensitive: true },
  "commerce.view": { roles: EVERYONE },
  "products.manage": { roles: MANAGERS },
  "products.publish": { roles: MANAGERS },
  "inventory.adjust": { roles: MANAGERS },
  "customers.manage": { roles: MANAGERS },
  "customers.anonymize": { roles: OWNER, sensitive: true },
  "conversations.view": { roles: EVERYONE },
  "orders.decide": { roles: MANAGERS },
  "orders.modify": { roles: MANAGERS },
  "orders.fulfil": { roles: EVERYONE },
  "integrations.manage": { roles: OWNER, sensitive: true },
  /** «Gestionar miembros y roles»: verlos no pide confirmar la identidad; cambiarlos, sí. */
  "members.view": { roles: OWNER },
  "members.manage": { roles: OWNER, sensitive: true, confirmIdentity: true },
  "audit.view": { roles: MANAGERS },
} as const satisfies Record<string, Rule>;

export type Capability = keyof typeof RULES;

const rule = (capability: Capability): Rule => RULES[capability];
export const CAPABILITIES: readonly Capability[] = Object.keys(RULES).filter((k): k is Capability => Object.hasOwn(RULES, k));
export const can = (role: MembershipRole, capability: Capability): boolean => rule(capability).roles.includes(role);
export const capabilitiesOf = (role: MembershipRole): Capability[] => CAPABILITIES.filter((c) => can(role, c));
export const isSensitive = (capability: Capability): boolean => rule(capability).sensitive === true;
export const requiresConfirmedIdentity = (capability: Capability): boolean => rule(capability).confirmIdentity === true;
