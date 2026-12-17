import type { webcrypto } from "node:crypto";

/**
 * Nombres del navegador que los tipos de Better Auth dan por existentes y que este proyecto no carga.
 * Declararlos aquí evita desactivar `skipLibCheck: false` en todo el repositorio.
 */
declare global {
  type HeadersInit = NonNullable<ConstructorParameters<typeof Headers>[0]>;
  type BufferSource = ArrayBufferView | ArrayBuffer;
  type JsonWebKey = webcrypto.JsonWebKey;
}
