/**
 * Intensidad reducida (O7, D-KIT-068; niveles N0 y N2, D-KIT-087): solo con `SAAS_TEST_QUICK=1`, que ponen
 * `pnpm test:quick` y `pnpm test:db:block`. Las cuatro pruebas de carga corren una muestra fija:
 * - C3, suspensión en la API: dos de los cinco cortes;
 * - B6-06, miembros: 20 repeticiones de 200;
 * - B8-19, inventario: una semilla de tres;
 * - B6-26, suspensión en la base: 20 rondas de 100.
 *
 * Nunca se usa en `pnpm check`, `pnpm test:db`, `pnpm defects` ni en el cierre de fase (N3): ahí corren enteras.
 * Sin la variable, la intensidad es completa: olvidarla ejecuta más, nunca menos.
 */
export const QUICK = process.env["SAAS_TEST_QUICK"] === "1";
