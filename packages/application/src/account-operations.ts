/** Cambios de una cuenta que cruzan `auth` y `app` (F1-B6, §6.5). Los mismos nombres que en la auditoría. */
export type AccountAction =
  | "account.created"
  | "account.password_changed"
  | "account.password_reset"
  | "account.second_factor_activated"
  | "account.second_factor_removed"
  | "account.backup_codes_regenerated";
export type StateAction = "user.suspended" | "user.reactivated";
export type OperationResult = "completed" | "failed" | "not_applied" | "unknown";

export interface NewOperation {
  /** Lo genera el servidor. Repetirlo no duplica nada. */
  id: string;
  action: AccountAction | "user.reactivated";
  userId: string;
  /** La propia persona, en la API; un administrador, en la plataforma. Sin actor: el comando del servidor. */
  actorId?: string | undefined;
  reason?: string | undefined;
  requestId?: string | undefined;
}

export interface PendingOperation {
  id: string;
  action: AccountAction | StateAction;
  userId: string;
  /** Reactivación interrumpida a la que sustituye una suspensión: hay que impedir que llegue a aplicarse. */
  replaces: string | undefined;
}

/** Puerto: intención y resultado de cada operación, en la base comercial y en la auditoría. */
export interface AccountOperations {
  begin(operation: NewOperation): Promise<void>;
  finish(id: string, result: OperationResult): Promise<void>;
  pending(olderThanSeconds: number): Promise<PendingOperation[]>;
}

export interface Suspension { operation: PendingOperation; tenantsWithoutOwner: string[] }

/** Quién cambia el estado de otra persona. Sin indicarlo: el comando del servidor. */
export interface Requester { actorId?: string | undefined; requestId?: string | undefined }

/** Puerto: estado global de los usuarios. Solo con la credencial de la plataforma. */
export interface UserStates {
  /** Desde que termina, no puede operar en ningún comercio. Falta el cambio en la cuenta y anotar el resultado. */
  suspend(input: { id: string; userId: string; reason: string } & Requester): Promise<Suspension>;
  /** Último paso de una reactivación ya empezada. Falla si otra suspensión la sustituyó. */
  reactivate(input: { id: string; userId: string } & Requester): Promise<void>;
}
