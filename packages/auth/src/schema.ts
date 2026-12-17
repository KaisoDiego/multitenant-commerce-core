import type { Generated } from "kysely";

/** Tablas de `auth` (migración 0002). Solo las columnas que este paquete consulta por su cuenta. */
export interface AuthSchema {
  "auth.users": {
    id: Generated<string>;
    name: string;
    email: string;
    two_factor_enabled: Generated<boolean>;
    status: Generated<"active" | "suspended">;
    updated_at: Generated<Date>;
  };
  "auth.sessions": {
    id: string;
    user_id: string;
    second_factor: boolean;
    surface: "panel" | "platform";
    /** Cuándo confirmó esta sesión la identidad. Better Auth no la conoce: nunca la copia a otra sesión. */
    confirmed_at: Date | null;
    ip_address: string | null;
    user_agent: string | null;
    expires_at: Date;
    created_at: Date;
    updated_at: Date;
  };
  "auth.accounts": {
    user_id: string;
    account_id: string;
    provider_id: string;
    password: string | null;
    updated_at: Generated<Date>;
  };
  "auth.verifications": { expires_at: Date };
  "auth.two_factors": { user_id: string };
  "auth.operation_results": { operation_id: string; outcome: "completed" | "abandoned" };
  "auth.login_attempts": { key: string; failures: number; blocked_until: Date; updated_at: Date };
}
