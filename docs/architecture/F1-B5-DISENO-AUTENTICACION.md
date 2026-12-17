# Diseño — Autenticación, sesiones y segundo factor

- Estado: `APPROVED` por el usuario con sus seis decisiones (D-KIT-028), revisión 1. Fase 1, bloque 5, autorizado en D-KIT-027. **Revisión 2: implementado y probado en local; integración en `main` autorizada por el usuario** (D-KIT-029); elecciones nuevas en §12, aprobadas en la misma decisión, y resultados en la [evidencia](../evidence/F1-b5-20261212-autenticacion.md).
- Fecha: 2026-12-12
- Base aprobada: D-KIT-012, P-008 a P-011, F1-B4-D5, F1-B4-D6, O-007 y O-008 ([registro](../decisions/DECISION_LOG.md)); [ADR-0004](../decisions/adr/ADR-0004-autenticacion-mfa.md)
- Fuentes: ENT-001 §4.1; ENT-006 §4; ENT-009 §12.1, §12.4, §12.5 y §12.7
- Código leído: Better Auth 1.7.30, la versión estable más reciente en npm a esta fecha y la usada en la [prueba técnica](../evidence/F1-riesgos-20261212-pruebas-tecnicas.md)

Etiquetas: **[CODE]** leído en el código, sin ejecutar; **[TEST-RESULT]** probado; **[PROPOSAL]** elección que espera aprobación (§9).

## 1. Alcance

| Incluido | No incluido |
|---|---|
| Entrar, salir, ver y cerrar sesiones, cambiar la contraseña | Registro público |
| Segundo factor con aplicación de códigos y códigos de respaldo | Códigos por correo o SMS, acceso con Google |
| Exigir el segundo factor al Owner | Matriz de permisos, miembros, auditoría y administradores de plataforma (bloque 6) |
| Esquema `auth`, rol `saas_auth` y clave foránea de membresías | Correo: verificación y recuperación (P-003 sigue sin aprobar) |
| Rutas de la API y pruebas | Pantallas del panel |

## 2. Cómo se usa Better Auth

**Sus rutas no se publican.** La API ofrece rutas propias en `/api/v1/auth/` (ENT-006) y llama por dentro al manejador de Better Auth. Razones:

- Better Auth trae más de treinta rutas. Su lista `disabledPaths` obliga a nombrar cada una que se quiere cerrar, así que una actualización podría abrir otras. [CODE]
- Cada ruta propia valida la entrada con un esquema estricto y rechaza campos desconocidos, como `trustDevice`.
- La respuesta de inicio de sesión de Better Auth incluye el identificador secreto de la sesión. [CODE] La nuestra no: solo viaja en la cookie.
- Los errores usan el formato uniforme de la API.

Se llama al manejador y no a las funciones internas, porque los límites de intentos solo se aplican en el manejador. [CODE]

| Ruta propia | Qué hace | Exige |
|---|---|---|
| `POST sign-in` | Correo y contraseña. Responde «dentro» o «falta el segundo factor» | — |
| `POST second-factor` | Código de la aplicación o de respaldo | Inicio pendiente |
| `POST sign-out` | Cierra esta sesión | Sesión |
| `GET session` | Usuario, si completó el segundo factor y sus comercios | Sesión |
| `GET sessions`, `POST sessions/revoke`, `POST sessions/revoke-others` | Ver y cerrar sesiones, con un identificador público en lugar del secreto | Sesión |
| `POST password` | Cambia la contraseña y cierra las demás sesiones | Sesión y contraseña actual |
| `POST second-factor/enroll` y `POST second-factor/activate` | Entrega la clave y los códigos de respaldo; se activa al confirmar un código | Sesión y contraseña |
| `POST second-factor/backup-codes` | Genera códigos nuevos y anula los anteriores | Segundo factor y contraseña |
| `POST second-factor/reset` | Retira el factor para cambiar de teléfono y cierra todas las sesiones | Segundo factor, contraseña y un código válido |

Better Auth permite desactivar el segundo factor solo con la contraseña y una sesión reciente. [CODE] La ruta `reset` exige además un código.

**Módulo nuevo `packages/auth`.** Es el único que importa Better Auth. El resto depende de una interfaz propia, como pide ENT-009 §12.1. [PROPOSAL]

## 3. Segundo factor

### 3.1 Qué exige cada rol

| Situación | Resultado |
|---|---|
| Owner sin segundo factor en esa sesión | No entra en ese comercio. Puede activar el factor y ver sus comercios |
| La misma persona, como Operator en otro comercio | Entra en el otro con normalidad |
| Admin u Operator | Opcional, pero si lo activan se exige siempre |
| Administrador de plataforma | Obligatorio; se aplica en el bloque 6 |

La regla se comprueba en un solo lugar: `asMember`, en `packages/db`, después de conocer el rol y antes de ejecutar la operación. Así ninguna ruta puede olvidarla. `AuthenticatedUser` pasa a incluir si la sesión completó el segundo factor, y solo lo construye el módulo de sesión.

**Límite:** la comprobación es del código, no de la base de datos. La función `access.enter_as_member` no conoce la sesión.

### 3.2 O-007: sesiones anteriores

Aprobado: al activar el segundo factor se cierran las demás sesiones.

**No basta por sí solo.** [INFERENCE] Alguien que conozca la contraseña podría iniciar sesión justo mientras se activa el factor. Su sesión, creada después del cierre, quedaría abierta sin segundo factor; y como Better Auth solo marca la **cuenta**, parecería válida.

**Complemento propuesto:** guardar en cada **sesión** si pasó por el segundo factor. El valor se decide al crearla, según la operación que la crea, nunca con datos del cliente. Una sesión sin la marca no sirve como Owner, aunque la cuenta tenga el factor activo. [PROPOSAL, decisión 1]

### 3.3 O-008: dispositivos de confianza

Aprobado: bloqueado para Owner y administradores de plataforma. **Propuesta: bloquearlo para todos.** Los roles cambian y son distintos en cada comercio: quien confió en un dispositivo siendo Operator podría ser Owner después. [PROPOSAL, decisión 2]

Dos barreras: las rutas rechazan `trustDevice` y la duración se configura en cero.

## 4. Sesiones y cookies

| Aspecto | Definición |
|---|---|
| Cookie | `HttpOnly`, `SameSite=Lax`, `Secure` y prefijo seguro fuera de desarrollo |
| Caché de sesión en la cookie | Desactivada (P-009): cada petición consulta la base |
| Duración | 7 días sin uso [PROPOSAL, decisión 5] |
| Operaciones sensibles | Piden otra vez la contraseña, y el código si hay segundo factor |
| Peticiones desde otros sitios | Se exige un origen permitido en toda escritura con cookie, también fuera de `/auth` |
| Revocar una membresía | No cierra la sesión: `asMember` la deniega en la operación siguiente (ENT-006 §4.2) |

[CODE] Better Auth guarda el identificador secreto de la sesión **sin cifrar** en `auth.sessions`. Quien lea esa tabla, o una copia de seguridad, puede suplantar sesiones abiertas. Lo reducen el rol separado y la protección de las copias; no se elimina.

## 5. Abuso

| Control | Definición |
|---|---|
| Por dirección IP | Límites de Better Auth, activados también fuera de producción y guardados en PostgreSQL. Por defecto están en memoria y solo se activan en producción [CODE] |
| Dirección IP real | La calcula la API con su lista de proxies de confianza y la entrega en una cabecera propia, que sobrescribe cualquier valor recibido |
| Por cuenta, contraseña | **Better Auth no lo tiene** [CODE]: repartiendo los intentos entre muchas IP no habría freno. Se añade una espera creciente por correo, sin bloqueo permanente, para que nadie pueda dejar fuera al dueño a propósito |
| Por cuenta, segundo factor | 10 fallos bloquean 15 minutos. Ya viene incluido [CODE] |
| Saber si un correo existe | Mismo mensaje exista o no, y Better Auth iguala el trabajo de calcular la contraseña [CODE] |
| Contraseña | De 12 a 128 caracteres, sin reglas de composición |

## 6. Base de datos

### 6.1 Esquema y rol (F1-B4-D6, aprobada)

| Elemento | Definición |
|---|---|
| Tablas | `auth.users`, `sessions`, `accounts`, `verifications`, `two_factors` y `rate_limits`, propiedad de `saas_owner` |
| Identificadores | `uuid`, compatibles con `memberships.user_id` |
| Creación | Migración SQL propia. Better Auth **no** crea tablas al arrancar; una prueba compara su esquema esperado con el real |
| `saas_auth` | Leer, insertar, modificar y borrar filas, solo en `auth`. Nada en `app` ni en `access` |
| `saas_app`, `saas_worker`, `saas_resolver` | Nada en `auth` |
| RLS | No: estas tablas no tienen comercio. Se protegen con permisos |

**Qué protege y qué no:** una inyección de SQL en las consultas del negocio no alcanza contraseñas ni sesiones. Pero el mismo proceso de la API tiene ambas credenciales, así que **no protege si ese proceso queda comprometido**.

El nombre del comercio y el rol se obtienen con `memberships_of_user`, ya existente. El pool de `auth` reutiliza la capa del bloque 4 que evita la caída del proceso ante una conexión cortada.

### 6.2 Clave foránea de membresías

`memberships.user_id` pasa a referenciar `auth.users`. Por el riesgo 19, se crea como migración de datos.

Eso tiene una consecuencia: hoy el comando exige que una migración de datos sea la única pendiente, y toda instalación nueva necesitaría varias ejecuciones a mano. **Propuesta:** que el comando avance por tramos, cada uno en su transacción, y se detenga en el primero que falle. [PROPOSAL, decisión 6]

Borrar un usuario con membresías da error. El borrado y la anonimización se diseñarán con O-005.

## 7. Secretos, registros y datos personales

- **Clave de Better Auth:** firma cookies y cifra los secretos del segundo factor. Va en `.env`, separada de la base. Perderla invalida todos los segundos factores. Better Auth admite claves con versión, lo que permite cambiarla. [CODE]
- **Registros:** los mensajes de Better Auth se sustituyen por eventos propios con identificador de usuario, operación y resultado. Nunca correos, contraseñas, códigos ni cookies.
- **Auditoría:** el registro permanente llega en el bloque 6. Hasta entonces los eventos solo quedan en los registros.
- **IP y navegador:** Better Auth los guarda en cada sesión. [CODE] Se conservan solo mientras exista la sesión y sirven para que la persona reconozca sus equipos.

## 8. Crear cuentas y recuperarlas

- **Sin registro público.** Las cuentas se crean con un comando de administración, hasta que el bloque 6 añada miembros y administración de plataforma. La contraseña inicial es aleatoria y se muestra una sola vez. [PROPOSAL, decisión 3]
- **Contraseña olvidada:** la recuperación por correo necesita un proveedor, y P-003 (Resend) no está aprobada. Mientras tanto la restablece el mismo comando, que además cierra todas las sesiones. **No sirve para comercios reales:** hay que resolverlo antes de abrir el servicio. [PROPOSAL, decisión 4]
- **Teléfono perdido:** códigos de respaldo. Si también se pierden, el comando retira el factor tras comprobar la identidad por fuera del sistema.

El comando usa la credencial `saas_auth`, deja constancia en el registro y no se expone por la API.

## 9. Decisiones que necesito

| # | Decisión | Recomendación | Si no se aprueba |
|---|---|---|---|
| 1 | Marcar en cada sesión si pasó el segundo factor, además de cerrar las otras | Sí | Queda una ventana breve al activar el factor |
| 2 | Bloquear los dispositivos de confianza para todos, no solo para Owner y plataforma | Sí | Hay que anularlos cada vez que alguien pase a Owner |
| 3 | Sin registro público; cuentas creadas por comando hasta el bloque 6 | Sí | Hace falta verificar correos, y por tanto un proveedor |
| 4 | Aplazar la recuperación por correo hasta decidir P-003 | Sí | Hay que contratar un proveedor ahora |
| 5 | Duraciones: sesión de 7 días sin uso; contraseña de 12 caracteres como mínimo | Sí | Indicar otros valores |
| 6 | Migraciones por tramos (§6.2) | Sí | Cada instalación nueva requiere varias ejecuciones manuales |

`packages/auth` amplía la lista de módulos de P-020 y `better-auth` pasa a ser dependencia del producto, en versión exacta. Aprobar este diseño aprueba ambas cosas.

## 10. Criterios de aceptación

Resultados en la [evidencia](../evidence/F1-b5-20261212-autenticacion.md). Se ejecutan contra PostgreSQL 18 con los roles reales y por las rutas reales de la API.

| ID | Prueba | Resultado esperado |
|---|---|---|
| B5-01 | Permisos de `saas_auth` y de los demás roles | Iguales a una lista cerrada; todo acceso cruzado da error |
| B5-02 | Esquema que espera Better Auth frente al creado | Sin diferencias; Better Auth no ejecuta cambios de esquema |
| B5-03 | Entrar, salir y reutilizar la cookie anterior | 401 tras salir |
| B5-04 | Cerrar una sesión desde otra y cambiar la contraseña | 401 en la petición siguiente de las sesiones cerradas |
| B5-05 | Tras la contraseña y antes del código | Ninguna ruta privada responde |
| B5-06 | Owner sin segundo factor en la sesión | Sin acceso a su comercio; sí como Operator en otro |
| B5-07 | Sesión previa a la activación del factor | 401 tras activarlo |
| B5-08 | Inicios de sesión simultáneos con la activación, repetidos | Ninguna sesión sin segundo factor entra como Owner |
| B5-09 | Enviar `trustDevice`, o una cookie de confianza fabricada | Rechazado; el segundo factor se sigue pidiendo |
| B5-10 | Cada ruta de Better Auth no incluida en §2 | 404 |
| B5-11 | Respuestas y registros de todos los flujos | Sin contraseñas, códigos, correos ni identificador secreto de sesión, salvo la entrega única de la clave y los códigos de respaldo al activar |
| B5-12 | Muchos intentos desde una IP, con cabeceras de IP falsas y desde muchas IP contra una cuenta | Frenados en los tres casos; reiniciar la API no borra los contadores |
| B5-13 | Correo inexistente frente a contraseña incorrecta | Misma respuesta |
| B5-14 | Escritura con cookie desde un origen no permitido | Rechazada |
| B5-15 | Código de respaldo usado dos veces, también a la vez | Solo funciona una |
| B5-16 | Retirar el factor sin código válido | Rechazado |
| B5-17 | Membresía revocada con sesión abierta (MT-14) | Denegada en la operación siguiente; el otro comercio no se afecta |
| B5-18 | Base nueva y base del bloque 4 con datos | Ambas llegan al mismo esquema; una membresía sin usuario detiene la migración |
| B5-19 | Texto de un cliente usado como usuario autenticado (cierra B4-19 por la API) | No compila y la API no lo acepta |
| B5-20 | Conexión de `auth` cortada en uso | Falla solo esa petición |

**Comprobar las propias pruebas:** quitar la regla del Owner, la marca de sesión, el cierre de sesiones al activar, el límite por cuenta y el control de origen. Cada defecto debe hacer fallar al menos una.

## 11. Riesgos residuales

| Riesgo | Gravedad | Tratamiento |
|---|:-:|---|
| API comprometida: alcanza `auth` y `app` | Alta | No se impide; igual que el riesgo 1 del bloque 4 |
| Lectura de `auth.sessions` o de una copia de seguridad | Alta | Rol separado; las copias dependen de P-015 |
| Fallo de seguridad en Better Auth | Alta | P-010, superficie mínima y versión exacta |
| Página falsa que pide contraseña y código | Media | Los códigos de aplicación no lo evitan. Las llaves de acceso lo harían, pero exigirían otro complemento (P-008) |
| Uso indebido del comando de administración | Media | Solo en el servidor, con registro |
| Sin recuperación por correo | Media | Decisión 4; bloquea la apertura a comercios reales |
| Repetir un código de la aplicación mientras siga vigente, unos 90 segundos | Media | Better Auth no recuerda los códigos usados. [CODE] Exige conocer también la contraseña |
| Activar el factor en una cuenta ajena que no lo tiene | Media | Quien conozca la contraseña puede activarlo con su propio teléfono. Lo corrige el comando de administración |
| Hacer esperar al dueño fallando a propósito con su correo | Media | Espera de 60 segundos como máximo cada vez, sin bloqueo permanente |
| Contraseña cambiada mientras un inicio con la anterior está en curso | Baja | Puede quedar esa sesión abierta. Se ve y se cierra en la lista de sesiones |
| Activación del factor interrumpida a mitad | Baja | Better Auth no la hace en una sola transacción. [CODE] Se entra con un código de respaldo o con el comando |

## 12. Elecciones hechas al implementar

**Aprobadas por el usuario (D-KIT-029).** No cambian las decisiones de §9.

| Elección | Motivo |
|---|---|
| Tabla `auth.login_attempts`, además de las seis de §6.1 | La espera por cuenta necesita contadores propios: Better Auth borra filas de `rate_limits` |
| Espera por cuenta: cinco fallos libres y luego 1, 2, 4, 8, 16, 32 y 60 segundos como máximo. Se olvida tras una hora | §5 no fijaba valores. Se aplica también a los códigos y a las operaciones que repiten la contraseña, donde Better Auth no cuenta los fallos si la sesión ya está abierta |
| El intento se registra antes de comprobar la contraseña | Muchos intentos simultáneos no pueden saltarse el contador |
| Si la cuenta tiene el factor activo, una sesión sin la marca se rechaza entera, con cualquier rol | Más estricto que §3.2, que solo lo pedía para Owner. Cumple «si lo activan se exige siempre» de §3.1 |
| Cambiar la contraseña, retirar el factor y ver o cerrar sesiones usan SQL propio en lugar del manejador | Las operaciones de Better Auth crean una sesión nueva sin la marca o no son una sola transacción |
| Toda escritura en `/api/v1/auth/` exige un origen permitido, aunque no lleve cookie | Evita que otro sitio inicie sesión en nombre de la persona |
| Código de error `too_many_attempts` con la cabecera `Retry-After`, en estado 429 | §5 no definía la respuesta |
| Las sesiones caducadas y los intentos antiguos se borran al iniciar sesión | Evita una tarea periódica por ahora |
| Cuentas, sesiones y claves locales en `.env.auth`, separado de `.env` | Una base del bloque 4 se actualiza sin reescribir su configuración |
| Regla de lint `oxc/no-async-endpoint-handlers` desactivada | Es para Express; Fastify sí gestiona los errores asíncronos |

**Sin resolver:** la configuración para un panel servido desde otro origen (CORS) llega con el panel.
