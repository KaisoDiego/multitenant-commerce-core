# Diseño — Comercios, miembros, permisos, plataforma y auditoría

- Estado: **revisión 2. Parte 6A `APPROVED`** con las condiciones C1 a C5 de §10.2 (D-KIT-031), implementada y probada en local: [evidencia](../evidence/F1-b6a-20261212-miembros-auditoria.md). Integración en `main` autorizada y elecciones de §14 aprobadas por el usuario (D-KIT-032). **Parte 6B `APPROVED`** y autorizada, con los ajustes A1 a A3 de §10.3 (D-KIT-033). Fase 1, bloque 6
- Fecha: 2026-12-12. Historial en §13
- Base aprobada: F1-B4-D3, D5, D7, D8, D11 y D14; P-007; P-011; D-KIT-028 ([registro](../decisions/DECISION_LOG.md)); diseños de los bloques [4](F1-B4-DISENO-ROLES-RLS.md) (§8) y [5](F1-B5-DISENO-AUTENTICACION.md)
- Fuentes: ENT-001 D02, D04 y §5.6; ENT-005 §4.1 y §4.6; ENT-006 §3.3, §4.2, §4.3 y §5.4; ENT-009 §3.2, §12.1, §12.3 y §12.4. Para PostgreSQL 18, su documentación oficial

Etiquetas: **[CODE]** comprobado en la implementación; **[DOC]** establecido en documentación, propia o de PostgreSQL 18; **[INFERENCE]** deducido, sin probar; **[PROPOSAL]** solución nueva que espera aprobación (§10).

## 1. Alcance

| Incluido | No incluido |
|---|---|
| Matriz de permisos completa y su comprobación en cada operación | Roles personalizados |
| Invitar miembros, cambiar su rol, suspenderlos y revocarlos | Envío de invitaciones por correo (P-003) |
| Nombre y zona horaria del comercio | Slug, moneda y visibilidad pública, que llegan con el catálogo |
| Crear, suspender y reactivar comercios; suspender usuarios | Suscripciones y cobros |
| Acceso excepcional de soporte, solo lectura | Escritura de soporte y suplantación de usuarios |
| Registro de auditoría permanente y verificable | Plazos de retención (O-005) |
| Rutas y pruebas | Pantallas |

**Omisión del bloque 5 que se corrige aquí:** ENT-005 exige poder suspender a un usuario en todos los comercios. El diseño del bloque 4 lo anunciaba para el bloque 5, y el del bloque 5 no lo recogió. Hoy no existe. [CODE]

### 1.1 Idea central de la revisión 2

`saas_app` **no recibe ningún permiso de escritura en este bloque.** Miembros, invitaciones, configuración y auditoría solo cambian mediante funciones de PostgreSQL revisadas, que son de un rol nuevo, `saas_guard`, en un esquema propio, `guard`. [PROPOSAL, decisión 10]

Cada función comprueba al actor, toma los bloqueos en un orden fijo, aplica la regla, hace el cambio y escribe la auditoría, todo en una transacción. Como no hay otra vía de escritura, las garantías no dependen del orden en que llame la API.

| Aspecto de `saas_guard` | Definición |
|---|---|
| Conexión | `NOLOGIN`, sin `BYPASSRLS`; ningún rol del producto puede asumirlo |
| Permisos | Solo las tablas y columnas de §7.2. Sin `DELETE` y sin acceso al esquema `auth` |
| Funciones | `SECURITY DEFINER`, `search_path` fijo en `pg_catalog, pg_temp`, sin SQL dinámico y sin llamar a funciones de `saas_owner`. `EXECUTE` retirado a `PUBLIC` al crearlas [DOC] |
| Por qué no ampliar `saas_resolver` | Seguiría siendo solo lector, como en el bloque 4 |
| Por qué no un disparador | §3.3 |

**Lo que no cambia:** PostgreSQL sigue sin saber quién hace la petición. El identificador del actor lo aporta el backend desde la sesión, igual que en `enter_as_member`. Con SQL arbitrario en `saas_app` se podría llamar a estas funciones en nombre de otra persona: es el riesgo 1 del bloque 4, aceptado con condiciones. Lo que ni así se puede hacer es saltarse sus reglas: dejar un comercio sin Owner, reutilizar una invitación o cambiar miembros sin auditoría.

## 2. Permisos

La matriz de ENT-006 §4.3 pasa a una sola tabla en `packages/domain`: cada capacidad, con los roles que la tienen y si es sensible.

**Ninguna operación puede olvidarla.** `asMember` exige indicar la capacidad. Comprueba, en este orden y dentro de la misma transacción: usuario, membresía y comercio activos; segundo factor del Owner; y capacidad del rol. Solo después ejecuta la operación. Una capacidad sin declarar no compila.

«Eliminar o cerrar el comercio» no tiene capacidad: ningún rol puede.

**Respuestas:** comercio ajeno, inexistente o suspendido, 404 sin motivo. Rol sin capacidad, 403: la persona ya sabe que pertenece al comercio.

**Límite:** la matriz es del código. Para las capacidades de este bloque, las funciones de `guard` vuelven a comprobar el rol en la base.

### 2.1 Operaciones sensibles (F1-B4-D14, aprobada)

**Orden único de bloqueos**, para toda función de `guard` y toda operación sensible futura:

| Orden | Fila | Modo |
|:-:|---|---|
| 1 | Estado del actor en `app.user_states` (§4.3). Al suspender o reactivar, también el del usuario afectado, por identificador ascendente | `FOR SHARE`; el afectado, `FOR NO KEY UPDATE` |
| 2 | El comercio, en `app.tenants` | `FOR NO KEY UPDATE` |
| 3 | Las membresías afectadas, incluida la del actor, por `id` ascendente | `FOR NO KEY UPDATE` |
| 4 | Invitación o autorización de soporte | `FOR NO KEY UPDATE` |
| 5 | Cadena de auditoría del comercio | `FOR NO KEY UPDATE` |
| 6 | Cadena de auditoría de la plataforma | `FOR NO KEY UPDATE` |

Después de bloquear se vuelve a leer y comprobar. [DOC] En `READ COMMITTED`, quien esperaba recibe la versión actualizada de la fila, y cada consulta de una función `VOLATILE` usa una imagen nueva.

- **El bloqueo del comercio ordena todo.** Dos cambios de miembros del mismo comercio van uno detrás de otro. D14 pide además bloquear la membresía, y se mantiene: protege de un cambio hecho por el administrador de PostgreSQL.
- **No frena el trabajo normal.** [DOC] `FOR NO KEY UPDATE` no choca con `FOR KEY SHARE`, el bloqueo que toman las claves foráneas. Las lecturas no bloquean nada.

| Sensible en este bloque | Sensible cuando exista |
|---|---|
| Miembros, roles e invitaciones; autorizar soporte; configuración del comercio | Integraciones y credenciales; anonimizar clientes |

Las sensibles futuras que no sean funciones de `guard` llamarán como primera instrucción a una función que tome los bloqueos 1 a 3. Se diseñará con la primera.

### 2.2 Confirmar la identidad

Antes de cambiar miembros o autorizar soporte se pide de nuevo la contraseña, y el código si la cuenta tiene segundo factor. `POST /api/v1/auth/confirm` deja **esa sesión** confirmada durante 10 minutos. [PROPOSAL, decisión 8]

| Requisito | Cómo se cumple |
|---|---|
| Propiedad del servidor | Columna `confirmed_at` en `auth.sessions`, con la hora de PostgreSQL. No viaja en la cookie ni en las respuestas, y ninguna ruta la acepta como dato |
| Credenciales según la cuenta | Contraseña siempre; código además si el factor está activo. La cuenta se lee en ese momento, no de la sesión |
| Sin reutilización | El cambio exige a la vez el identificador de la sesión y el del usuario |
| Intentos repetidos | Cuentan en las esperas por cuenta del bloque 5 |
| Carrera con un cambio de contraseña o de factor | Al guardar se bloquea la fila de la contraseña, se comprueba que sigue siendo la verificada y que el factor no ha cambiado. Si cambió, no se confirma |

| Hecho | Efecto en la confirmación |
|---|---|
| Sesión cerrada, revocada o vencida | Desaparece con su fila |
| Cambio de contraseña | Se borra también en la sesión que se conserva, en la misma transacción. Hoy esa sesión sobrevive [CODE] |
| Activar el factor o regenerar los códigos de respaldo | Se borra en todas las sesiones de la cuenta |
| Retirar el factor o restablecer por comando | Todas las sesiones se cierran [CODE] |

Better Auth crea la sesión nueva al activar el factor copiando campos de la anterior. [CODE] El gancho que hoy fija la marca de segundo factor fijará también `confirmed_at` en vacío.

**No sustituye nada:** solo prueba que la persona conoce las credenciales de la cuenta. Membresía, rol, estado del usuario y del comercio se comprueban igual, en la operación.

**Límite:** la exige el código, no PostgreSQL: `guard` no ve `auth`. Se comprueba al empezar; una operación ya iniciada puede terminar aunque la confirmación venza entretanto.

## 3. Miembros

### 3.1 Invitaciones

Sin proveedor de correo, **el Owner copia un enlace y lo envía por su cuenta**, por ejemplo por WhatsApp. [PROPOSAL, decisión 1]

1. El Owner indica correo y rol. La API genera 32 bytes al azar y guarda solo su SHA-256. El enlace se muestra una vez, vence a las 72 horas y sirve una vez. Solo puede haber una invitación pendiente por correo y comercio.
2. Quien lo abre ve el nombre del comercio y el rol. Entra con su cuenta o, si ese correo no tiene, crea una con su contraseña.
3. El correo de la cuenta debe coincidir con el de la invitación.
4. Si el rol es Owner, debe activar el segundo factor antes de poder entrar en el comercio.

Al Owner **no se le dice** si el correo ya tiene cuenta.

#### Aceptar sin contexto de comercio

**El fallo de la revisión 1:** la función fijaba el contexto normal del comercio y después `saas_app` creaba la membresía. Entre ambos pasos, alguien que aún no era miembro podía leer todo lo que `saas_app` ve de ese comercio.

| Alternativa | Valoración |
|---|---|
| A. Contexto normal y confiar en que la API haga solo lo previsto (revisión 1) | Rechazada: PostgreSQL no impide leer el resto |
| B. Un contexto propio, `app.invitation_id`, con políticas para esa invitación y para insertar esa membresía | Posible, pero `saas_app` necesita escribir en dos tablas y una garantía añadida de que consumir y crear van juntos |
| **C. Una sola función, `guard.accept_invitation`, que lo hace todo y no fija ningún contexto** | **Recomendada.** La más simple: no existe un estado intermedio |

`guard.accept_invitation(token, usuario, correo, operación)`:

1. Calcula la huella y busca la invitación, sin bloquear, para conocer el comercio.
2. Toma los bloqueos de §2.1. El actor es quien acepta.
3. Con todo bloqueado, comprueba: invitación pendiente y vigente; correo igual; comercio activo; usuario no suspendido; y **que quien invitó siga siendo Owner activo**, para que un Owner expulsado no conserve enlaces útiles.
4. Crea la membresía, o reactiva la revocada. Si ya es miembro activo o suspendido, rechaza: una invitación no levanta una suspensión.
5. Marca la invitación como consumida, borra de ella el correo y escribe la auditoría.

Devuelve solo «aceptada» o «no válida», sin motivo. **La transacción nunca tiene `app.tenant_id`**, así que las políticas de RLS no muestran ninguna fila del comercio. El acceso empieza en la petición siguiente, por `enter_as_member`, que vuelve a leer la membresía ya confirmada. **Esa es la única transición a contexto de miembro**, y no puede ocurrir antes: en la transacción de aceptación nadie la ejecuta, y en cualquier otra la membresía aún no existiría.

- **Compatible con `FORCE`:** las tablas conservan `ENABLE` y `FORCE`. `saas_guard` no es su dueño ni tiene `BYPASSRLS`: accede por políticas propias y permisos por columna, igual que `saas_resolver` en el bloque 4.
- **Lo único visible antes de aceptar** es lo que devuelve `preview_invitation`: nombre del comercio, rol ofrecido y vencimiento. No indica el correo invitado, ni quién invita, ni otros miembros.

- **Dos aceptaciones a la vez:** la segunda espera en la fila del comercio y, al seguir, ve la invitación consumida. Además, la membresía es única por comercio y usuario. [CODE]
- **`saas_app`** puede ver las invitaciones de su comercio, pero no la columna de la huella. Conocer la huella tampoco sirve: la función pide el valor original.
- **Crear la cuenta y aceptar son dos transacciones**, porque usan credenciales distintas. Antes de crearla se valida el enlace con `guard.preview_invitation`. Si el proceso cae en medio, queda una cuenta sin comercios y la persona repite el último paso entrando con ella.

#### El correo no está verificado

**Que el correo escrito coincida con el de la invitación no demuestra que la persona sea dueña de ese correo.** El enlace solo demuestra que alguien lo recibió del Owner. No es una verificación de identidad.

| Aspecto | Consecuencia |
|---|---|
| Un Owner invita una dirección ajena y acepta él mismo | Obtiene una segunda cuenta con el correo de otra persona |
| Trazabilidad | La auditoría identifica **cuentas**, no personas. Esa cuenta podría usarse para atribuir acciones a otro |
| Separación de funciones | Un Owner con dos cuentas cumple en falso «otro Owner lo aprobó». Las reglas que exigen personas distintas comparan cuentas |
| Dueño real del correo | No podrá crear otra cuenta con él, porque es único, hasta que se resuelva a mano |
| Límite de uso | Aceptable para comercios de prueba y conocidos. **Antes de abrir a comercios reales debe resolverse junto con P-003** |

**Qué se considera suficiente para aceptar en esta etapa:** una sesión válida, el enlace original y que el correo *declarado* por la cuenta coincida. Se llama «identidad declarada», nunca verificada. [PROPOSAL, decisión 1]

**Si la persona legítima aparece después:** no hay registro público, así que llegará con una invitación de otro comercio. El correo ya tiene cuenta, no conoce su contraseña y no puede aceptar. **No debe usarse el comando para restablecerla:** le entregaría también los accesos y el historial de quien la creó. Hasta resolver P-003, se suspende la cuenta usurpada y el caso espera una decisión manual. No hay un procedimiento automático, y este diseño no pretende que lo haya.

**Compatibilidad con la verificación futura:**

- Todas las cuentas nacen con `email_verified = false`. [CODE] Nada en este bloque lo cambia ni lo muestra como verificado.
- Cada invitación guarda con qué regla se creó: `declarado` o `verificado`. Las pendientes al activar P-003 conservan la suya hasta vencer, como máximo 72 horas. Las nuevas exigirán verificación.
- La membresía pertenece a la cuenta, no al correo. Verificar un correo **nunca** mueve membresías de una cuenta a otra ni fusiona cuentas.
- Si alguien demuestra ser dueño de un correo usado por otra cuenta, esa cuenta se suspende y el caso se resuelve a mano. Nunca se entrega la cuenta existente, porque llevaría los accesos de otra persona.

### 3.2 Cambios y último Owner

| Estado actual | Puede pasar a | Cómo |
|---|---|---|
| Activa | Otro rol, suspendida, revocada | Owner, también sobre sí mismo |
| Suspendida | Activa, revocada | Owner |
| Revocada | Activa | Solo con una invitación nueva |

**Ningún comercio queda sin una membresía de Owner activa.** Un cambio que lo provocaría se rechaza con `last_owner`.

Todos pasan por `guard.change_member(actor, membresía, rol, estado, versión, operación)`, que toma los bloqueos de §2.1 y, con ellos, comprueba que el actor sea Owner activo, que la versión sea la leída y que quede otro Owner activo. Un comercio nuevo nace con su Owner (§4.2) y `accept_invitation` solo añade. No hay más rutas de escritura.

**Las sesiones no se cierran** al cambiar una membresía: cada petición vuelve a leerla y la persona puede tener otros comercios (ENT-006 §4.2).

Nombres y correos viven en `auth`, que `saas_app` no puede leer. La API los obtiene aparte, solo para los miembros ya leídos de ese comercio.

### 3.3 Por qué funciones y no un disparador

**El fallo de la revisión 1:** un disparador que bloquea el comercio al cambiar una membresía llega tarde. [DOC] El `UPDATE` toma el bloqueo de la fila, y un disparador `AFTER` se ejecuta al final de la instrucción, con ese bloqueo ya tomado. El orden real sería membresía y después comercio, al revés que D14. Una operación sensible con el comercio bloqueado y esperando esa membresía produciría un bloqueo mutuo. La documentación no precisa si un disparador `BEFORE` se ejecuta antes de tomar el bloqueo, así que tampoco se usa como garantía.

| Alternativa | Por qué no |
|---|---|
| Disparador más disciplina en la API | El SQL directo invierte el orden |
| Bloqueo consultivo (`pg_advisory_xact_lock`) por comercio, dentro de un disparador | Mismo problema: se toma después de la fila |
| El mismo bloqueo consultivo al comienzo de la función | Ordenaría bien los cambios de miembros, pero no aporta nada sobre la fila del comercio y es más débil: solo obliga a quien lo pide. Suspender el comercio con un `UPDATE` no lo respetaría, y cualquier rol puede retenerlo. La fila ya existe y la bloquean todos |
| `SELECT … FOR UPDATE` del comercio dentro del disparador | No corrige el orden: la membresía ya está bloqueada |
| Aislamiento `SERIALIZABLE` | Solo protege si todas las transacciones lo usan, y obliga a reintentar |
| **Quitar la escritura directa y entrar siempre por una función** | **Elegida.** El orden lo fija la única vía que existe |

**Escrituras directas permitidas a `saas_app` sobre `memberships`: ninguna.** Con SQL directo recibe un error de permisos. Si llama a la función, la función impone el orden y la regla.

**Escenarios.** A y B son Owner del mismo comercio:

| # | A la vez | Resultado esperado |
|---|---|---|
| 1 | A revoca a B y B revoca a A | Gana el primero en bloquear el comercio. El otro espera, deja de ser Owner activo y se rechaza. Queda uno |
| 2 | A y B se degradan a sí mismos | El segundo recibe `last_owner` |
| 3 | B, único Owner, se revoca mientras C acepta una invitación de Owner hecha por B | Si C acepta antes, ambos se aplican. Si no, la revocación se rechaza por `last_owner`; la aceptación sigue siendo válida |
| 4 | A cambia la configuración mientras B revoca a A | O el cambio se confirma antes de la revocación, o se rechaza |
| 5 | Se suspende el comercio durante un cambio de miembros | Lo mismo: el comercio es el bloqueo común |
| 6 | Se suspende a A en la plataforma durante su operación | §4.3: o termina antes de la suspensión, o se rechaza |
| 7 | `UPDATE` directo sobre `memberships` con `saas_app` | Error de permisos |

**Por qué no hay bloqueo mutuo:** todas las transacciones toman los bloqueos en el mismo orden, cada una trabaja en un solo comercio, y las filas de un mismo paso se toman por identificador ascendente. Así, dos administradores que se suspendan entre sí tampoco se bloquean. [INFERENCE, B6-06, B6-26 y B6-28]

### 3.4 Errores y reintentos

| Error | Qué se sabe | Qué se hace |
|---|---|---|
| Bloqueo mutuo o conflicto de serialización informado por PostgreSQL | La transacción se deshizo entera | Se repite completa, hasta 3 veces, con una espera breve al azar. Cada caso se registra: no debería ocurrir |
| Espera máxima por un bloqueo | Se deshizo | Conflicto al cliente; no se repite solo |
| Conexión perdida al confirmar | **No se sabe** si se aplicó | Se repite con el mismo identificador de operación |

**Sin duplicar:** cada petición que cambia algo lleva un identificador de operación, generado por el servidor. Con los bloqueos tomados, la función busca si ese identificador ya figura en la cadena de auditoría del comercio. Si está, devuelve el resultado anterior y no hace nada. Un índice único por cadena, operación, acción y resultado lo asegura. Si es el cliente quien repite la petición, lo frenan la versión leída, el uso único del enlace y la invitación pendiente única.

## 4. Plataforma

### 4.1 Quién y desde dónde

- `app.platform_admins`: una fila por persona, con estado. Segundo factor obligatorio. Sin cuentas compartidas.
- **Se nombran y retiran solo con un comando en el servidor**, no por una ruta: un administrador comprometido no puede crear otros.
- **Proceso aparte, `apps/platform`.** [PROPOSAL, decisiones 2 y 14]

| Aspecto | Definición |
|---|---|
| Red | Escucha solo en `127.0.0.1` del servidor. Se llega con un túnel SSH y una clave personal por administrador. Sin dominio público ni ruta en el proxy |
| Personas | Túnel, y después contraseña y segundo factor. En cada petición se comprueba que siga activa en `platform_admins` |
| Sesiones | Separadas de las del panel por un campo en `auth.sessions` que fija el servidor. La sesión de un proceso no sirve en el otro |
| Credenciales de PostgreSQL | `saas_platform`, `saas_support` y `saas_auth`. **No tiene `saas_app`.** La API pública no tiene las dos primeras, y el worker no tiene ninguna de las tres |
| Dónde se guardan | Archivo propio, legible solo por el usuario de sistema de este proceso, distinto del de la API. Cómo se cifran depende de P-004. **Cada proceso se niega a arrancar si encuentra en su entorno una credencial que no le corresponde**, y la API no tiene ninguna ruta ni función que devuelva configuración |
| PostgreSQL | Cada rol, admitido solo desde donde corre su proceso y con un máximo de conexiones. `saas_platform` no tiene permisos directos sobre tablas comerciales: ejecuta funciones de `guard` y lee comercios y administradores |
| Claves de Better Auth | Las mismas que la API: hacen falta para leer los segundos factores |

**Un proceso aparte no garantiza el aislamiento por sí solo.** Riesgos que permanecen:

| Riesgo | Consecuencia |
|---|---|
| Ambos comparten `auth` | Una API pública comprometida puede crear una sesión a nombre de un administrador. **La barrera es el túnel**, que no depende de `auth` |
| Comparten servidor y PostgreSQL | Quien controle el servidor controla ambos |
| Equipo o clave SSH de un administrador robados | Falta la contraseña y el código, pero la barrera de red cae |
| `apps/platform` comprometido | Alcanza cuentas (`saas_auth`), suspende comercios y crea otros. No puede nombrarse Owner de uno existente con las credenciales de la plataforma, pero **sí tomar la cuenta de un Owner** a través de `auth` |

### 4.2 Qué puede hacer

| Operación | Detalle |
|---|---|
| Crear comercio | Con su primer Owner, en la misma función y transacción. Si la persona no tiene cuenta, se crea antes y su contraseña se muestra una vez |
| Suspender o reactivar comercio | Con motivo. Efecto en la operación siguiente (F1-B4-D8). Nadie del comercio entra, tampoco a leer |
| Suspender o reactivar usuario | Con motivo (§4.3) |
| Ver comercios | Nombre, slug, estado y fechas. Ni miembros ni datos comerciales |
| Pedir acceso de soporte | §5 |

**Riesgo principal:** quien pueda crear membresías puede nombrarse Owner de un comercio ajeno y saltarse la autorización del §5. Por eso `saas_platform` **no tiene ningún permiso sobre `memberships`**. Solo ejecuta `guard.create_tenant`, que crea comercio y Owner juntos y no admite un comercio existente. [PROPOSAL, decisión 3]

**Consecuencia:** si un comercio pierde a su único Owner, la plataforma no puede nombrar otro por la vía ordinaria. Ver §4.4.

**Otro camino hacia lo mismo:** `pnpm auth:account` puede cambiar la contraseña y retirar el factor de un Owner. Sigue siendo solo de servidor, nunca una ruta, y desde este bloque queda en la auditoría.

### 4.3 Suspensión global de usuarios

**El fallo de la revisión 1:** guardar el estado solo en `auth` deja una ventana. La API lee la sesión con una conexión y opera con otra; una suspensión confirmada entre ambas no detendría la operación.

**Corrección:** dos barreras, cada una en la base que consulta su propia credencial. [PROPOSAL, decisión 11]

| | Estado de la cuenta | Estado para operar |
|---|---|---|
| Dónde | `auth.users.status` | `app.user_states`: usuario y estado. Sin fila equivale a activo |
| Quién lo consulta | `packages/auth`, en cada petición, junto con la sesión | `enter_as_member` y `memberships_of_user`, y cada función de `guard`, **en la misma transacción que la operación** |
| Credencial | `saas_auth` | `saas_app`, a través de esas funciones |
| Qué impide | Iniciar sesión y usar cualquier ruta privada | Entrar en cualquier comercio |

`saas_resolver` recibe lectura de las dos columnas de `app.user_states`. Ni `saas_resolver`, ni `saas_app`, ni `saas_guard` reciben acceso a `auth`, y `saas_auth` sigue sin acceso a `app`. Las membresías no se modifican: al reactivar, cada una conserva su rol y su estado.

**Suspender:**

1. `guard.set_user_state` marca al usuario en `app` y lo audita. Confirmado esto, **ya no puede operar en ningún comercio**.
2. Con `saas_auth`, en una transacción: estado suspendido y borrado de todas sus sesiones.
3. Se registra el resultado (§6.5).

**Reactivar** sigue el orden contrario: primero `auth`, borrando otra vez las sesiones, y por último `app`. En ambos casos, una caída a mitad deja al usuario bloqueado, nunca a medio habilitar. La reconciliación completa una suspensión interrumpida; una reactivación se repite a mano.

| Situación | Resultado |
|---|---|
| Inicio de sesión de un suspendido | Rechazado al crear la sesión, con la misma respuesta que una contraseña incorrecta |
| Inicio en curso que crea su sesión justo después del borrado | La sesión existe, pero no sirve: **manda el estado, no la ausencia de sesiones**. Se borra al reactivar |
| Petición ya autenticada que aún no entró en el comercio | `enter_as_member` la deniega |
| Operación no sensible que ya entró | Puede terminar; la siguiente se deniega. Igual que la revocación (bloque 4, §7.7) |
| Operación sensible en curso | Tiene bloqueada la fila de estado del actor. La suspensión espera a que termine, o gana y la operación se rechaza. **Nunca termina después** |
| Restablecer la contraseña de un suspendido | No lo reactiva |

Para que exista una fila que bloquear, las funciones de `guard` la crean como activa si falta, antes de bloquearla. Así no hace falta una migración que inserte datos, que el bloque 4 no permite todavía.

**Único Owner suspendido:** la plataforma debe poder frenar un abuso, así que se permite. El comercio conserva su membresía de Owner, pero nadie puede administrarlo hasta reactivarla o aplicar §4.4. Quien suspende recibe un aviso con los comercios afectados. Además, `change_member` no cuenta como Owner disponible a quien esté suspendido.

**Workers y tareas.** Hoy no hay ninguna. [CODE] Regla para la primera cola:

| Tarea | Con el usuario suspendido |
|---|---|
| Efecto ya decidido que pertenece al comercio, como avisar de un pedido aceptado | Continúa |
| Ejerce la autoridad del usuario o le entrega datos, como una exportación | Guarda quién la pidió. La función de entrada comprueba su estado y membresía al ejecutarse, y la rechaza |

Es un requisito nuevo para `enter_for_job`, que sigue sin aprobarse ni instalarse (F1-B4-D13).

**Mientras no exista 6B:** `pnpm auth:account suspend` y `reactivate`, con correo y motivo obligatorios, solo en el servidor. Ejecuta exactamente estas funciones con `saas_platform` y `saas_auth`. En 6B la ruta de la plataforma llamará a las mismas.

### 4.4 Emergencia: recuperar un comercio sin Owner

**Fuera de la aplicación.** Solo para un comercio cuyo único Owner no puede volver. Si solo perdió la contraseña o el teléfono, se usa el comando de cuentas. **No es un mecanismo de soporte**, y soporte no puede cambiar propietarios en ningún caso. [PROPOSAL, decisión 13]

| Paso | Exigencia |
|---|---|
| 1. Solicitud | Por escrito, con motivo. Se espera 72 horas y se avisa al Owner anterior por todos los medios conocidos |
| 2. Titularidad | Identidad de quien solicita y prueba de que el comercio es suyo o lo representa. Se guarda la referencia al expediente, no las copias de documentos en la base |
| 3. Doble control | Una persona prepara y otra distinta aprueba. Ninguna puede ser la beneficiaria |
| 4. Registro previo | Constancia en el destino externo de §6.4, confirmada **antes** de tocar la base |
| 5. Ejecución | El administrador de PostgreSQL, con cuenta personal, ejecuta un script de un solo uso, revisado y con su SHA-256: un comercio, un usuario, una transacción, con los bloqueos de §2.1 y auditoría en ambas cadenas. El script no instala ninguna función, rol ni permiso, y caduca a las 24 horas de aprobarse |
| 6. Cierre | Nuevo checkpoint confirmado, comparación antes y después, y aviso al comercio |
| 7. Revisión | Otra persona que no participó lo revisa en 7 días |

**Límite actual:** exige al menos tres personas. Mientras el proyecto no las tenga, **este procedimiento no puede ejecutarse**, y el comercio queda sin recuperación. No debe rebajarse sin una decisión expresa.

## 5. Acceso excepcional de soporte

**F1-B4-D7, aprobada:** lo autoriza el Owner del comercio, con vencimiento corto.

| Paso | Quién | Qué ocurre |
|---|---|---|
| 1. Solicitud | Administrador de plataforma | Motivo, grupos de datos y duración. Caduca a las 24 horas sin respuesta |
| 2. Decisión | Un Owner, con identidad confirmada | Aprueba o rechaza. No puede ampliar ni ser la misma cuenta que solicita. El plazo empieza al aprobar |
| 3. Uso | Quien lo solicitó, nadie más | Cada consulta se registra y confirma antes de leer (§5.1, B4-26) |
| 4. Cierre | Owner o solicitante, o el vencimiento | La consulta siguiente se deniega |

- **Duración:** 1 hora por defecto y 4 como máximo. [PROPOSAL, decisión 6]
- **Solo lectura.** `saas_support` únicamente tiene `SELECT`.
- **Grupos en este bloque:** configuración, miembros (sin nombre ni correo), integraciones (sin credenciales) y auditoría. Clientes, pedidos y conversaciones tendrán cada uno el suyo cuando existan. Lo limitan políticas por grupo.

### 5.1 Registro durable antes de cada lectura

Un `INSERT` dentro de una transacción abierta no es un registro: puede revertirse. El intento se confirma en **otra transacción, con otra credencial**, antes de leer.

| Paso | Conexión | Qué ocurre |
|---|---|---|
| 1 | `saas_support` | Abre la transacción de lectura. Todavía no ve nada. Obtiene su número de proceso y su hora de inicio de transacción |
| 2 | `saas_platform` | `guard.open_support_access`: comprueba autorización, persona, comercio y grupo. Guarda el intento, vinculado **a esa transacción lectora**, y lo audita. **`COMMIT`** |
| 3 | `saas_support` | Solo si el paso 2 se confirmó: `access.enter_as_support` busca el intento y fija comercio y grupo. Después, la lectura |
| 4 | `saas_support` | Termina la transacción |
| 5 | `saas_platform` | `guard.close_support_access`: resultado y cantidad de filas, nunca su contenido. `COMMIT` |
| 6 | — | Solo entonces se entregan los datos |

**Por qué la lectura no puede adelantarse:** [DOC] una transacción nunca ve filas sin confirmar de otra. Si el paso 2 falló, se revirtió o sigue abierto, `enter_as_support` no encuentra el intento y devuelve cero filas. No depende de que el código respete el orden.

**Por qué cada intento sirve una sola vez:** `enter_as_support` compara el número de proceso y la hora de inicio de la transacción con los guardados. Otra transacción, aunque use la misma conexión, no coincide. Así se evita una marca de «usado», que obligaría a escribir durante la lectura. [INFERENCE, B6-29] La hora se transmite como texto, con microsegundos: el tipo de fecha de JavaScript los pierde.

**Durabilidad:** [DOC] `COMMIT` espera a que el registro llegue al disco salvo con `synchronous_commit = off`, y cualquier usuario puede desactivarlo en su transacción. Por eso la función lo activa para la suya y se niega a continuar si el servidor tiene `fsync` desactivado. Protege de la caída de PostgreSQL, no de la pérdida del disco: eso lo cubren las copias (P-015) y §6.4.

| Fallo | Resultado |
|---|---|
| El registro falla o se rechaza | No se lee nada |
| Se pierde la conexión al confirmar el registro | No se sabe si quedó. Se trata como fallido; un intento nuevo usa otro identificador |
| La lectura falla o se revierte | El intento permanece, porque es de otra transacción. Se anota «fallida» |
| Falla el paso 5 | Los datos no se entregan. Queda abierto, y a los 5 minutos la reconciliación lo marca «resultado desconocido» |
| Se revoca la autorización entre los pasos 2 y 3 | `enter_as_support` la comprueba otra vez y deniega |
| Se revoca con la lectura en curso | Esa termina; la siguiente se deniega |

**Trazabilidad completa:** cada intento guarda el identificador de su autorización, y esta el de su solicitud, con quién pidió, quién aprobó, motivo, grupos y vencimiento. El resultado guarda el del intento. Los cuatro figuran también en la cadena de auditoría del comercio.

| Rol | Puede | No puede |
|---|---|---|
| `saas_support` | Leer, y ejecutar `enter_as_support` | Escribir, registrar intentos, o solicitar, aprobar o ampliar autorizaciones |
| `saas_platform` | Solicitar, registrar el intento y su resultado | Aprobar, cambiar grupos o plazos tras la solicitud, o leer datos comerciales |
| `saas_app` | Aprobar, rechazar o revocar, como Owner | Solicitar, registrar intentos o usar el acceso |

Ningún rol reúne pedir, aprobar y leer. El registro lo escribe `guard`, así que anotar un intento no da a soporte ningún permiso de escritura.

Intento y resultado comparten identificador. «Abierto» sin resultado significa **pudo haberse leído**: se interpreta siempre en contra de quien accedió.

**Límites:**
- Si ningún Owner responde, o el comercio está suspendido, **no hay acceso de soporte**.
- Dentro de la transacción autorizada se podría leer más de una vez, pero solo de ese comercio y ese grupo.
- Con SQL arbitrario, `saas_support` podría fijar el contexto sin pasar por la función, igual que el riesgo 1 del bloque 4. Solo puede leer, y sus credenciales no están en la API pública.

## 6. Auditoría

`app.audit_logs` es el único registro de auditoría, para 6A y 6B. **Solo `guard` escribe en él.** Nunca contiene correos, contraseñas, códigos, enlaces ni valores de clientes: las personas figuran por identificador.

| Se registra | Cuándo |
|---|---|
| Miembros, roles, invitaciones y configuración | En la misma transacción que el cambio: o quedan los dos o ninguno |
| Comercios y administradores de plataforma | Igual |
| Soporte: solicitud, decisión, cada intento, su resultado y cierre | §5.1 |
| Suspensión de usuarios y seguridad de la cuenta | Intención y resultado (§6.5) |
| Denegaciones relevantes (bloque 4, §8.3) | En transacción aparte; como máximo una por persona, comercio y hora, para que nadie llene la tabla |

- **Quién la lee:** Owner y Admin, solo la de su comercio, incluidos los accesos de soporte. Con cursor (ENT-006 §3.5).
- **Nadie la modifica:** ningún rol de ejecución tiene `UPDATE` ni `DELETE`. Disparadores por fila y por instrucción rechazan `UPDATE`, `DELETE` y `TRUNCATE` también al dueño. **Es una barrera contra errores:** [DOC] el dueño de una tabla puede desactivar sus disparadores.

### 6.1 Cadenas y orden

**Una cadena por comercio y una de plataforma**, para lo que no tiene comercio: usuarios, administradores, cuentas y denegaciones. [PROPOSAL, decisión 7]

`app.audit_chains` guarda de cada cadena su identificador, el comercio, el último número, la última huella y si está en duda (§6.3).

1. La función bloquea la fila de la cadena. Es siempre el último bloqueo (§2.1), y dura hasta el final de la transacción.
2. Número nuevo = último + 1. Huella nueva, calculada con la anterior.
3. Inserta el registro y actualiza la cadena.

**El orden total es el número, no la fecha.** Dos escrituras de una misma cadena nunca calculan a la vez. Como el número no sale de una secuencia de PostgreSQL, una transacción revertida lo devuelve: **no hay huecos legítimos**, y cualquier hueco es una eliminación.

**Inicio:** la cadena se crea con su comercio o, si ya existía, con su primer evento. Su registro número 1 es «cadena creada», con una huella anterior fija: SHA-256 de `SAAS-AUDIT-V1-GENESIS` seguido del identificador de la cadena. La creación se anota también en la cadena de plataforma. Así, borrar entera la de un comercio deja rastro en la otra.

### 6.2 Huella

**SHA-256**, con la función `sha256` incluida en PostgreSQL. [DOC] Se calcula en la base y la verifica aparte un programa en Node: dos implementaciones, con los mismos casos de prueba.

**Campos, en este orden exacto:**

| # | Campo | # | Campo |
|:-:|---|:-:|---|
| 1 | Versión: `SAAS-AUDIT-V1` | 10 | Acción |
| 2 | Identificador de la cadena | 11 | Tipo de objeto |
| 3 | Número | 12 | Identificador del objeto |
| 4 | Huella anterior | 13 | Resultado |
| 5 | Identificador del registro | 14 | Identificador de operación |
| 6 | Comercio | 15 | Identificador de la petición |
| 7 | Fecha | 16 | Motivo |
| 8 | Tipo de actor | 17 | Contexto |
| 9 | Identificador del actor | | |

Son todas las columnas de la tabla, salvo la propia huella. Añadir una exige una versión nueva.

**Serialización, sin ambigüedad:** cada campo se convierte a texto UTF-8 y se escribe como `longitud en bytes` + `:` + `contenido` + `,`. Un nulo es solo `-,`, distinto del texto vacío, que es `0:,`.

| Tipo | Texto |
|---|---|
| Identificadores | Minúsculas con guiones |
| Números | Decimal, sin ceros a la izquierda |
| Huellas | Hexadecimal en minúsculas |
| Fecha | Microsegundos desde 1970 en UTC, como entero. Se toma con la cadena ya bloqueada |
| Contexto | El texto JSON **tal como se guardó**, en una columna de texto con comprobación de que es un objeto JSON. No se vuelve a generar, así que no depende del orden de las claves |

### 6.3 Verificación

`pnpm audit:verify` recorre cada cadena desde el número 1, recalcula y compara con la tabla de cadenas y con los checkpoints externos.

| Alteración | Se detecta por |
|---|---|
| Cambiar un registro | Su huella no coincide |
| Borrar uno intermedio | Falta un número |
| Insertar o reordenar | Número repetido o huella anterior que no coincide |
| Borrar los últimos, sin tocar la tabla de cadenas | El último número no coincide |
| Borrar los últimos **y** ajustar la tabla de cadenas | Solo con un checkpoint externo posterior al corte |
| Borrar una cadena entera | Su creación consta en la de plataforma, y en los checkpoints |
| Recalcular todo desde el registro alterado | Solo con un checkpoint externo que incluya ese registro o uno posterior |

Resultado por cadena: **íntegra hasta N y confirmada fuera hasta M**, o la primera discrepancia. **El génesis se comprueba igual que el resto:** el registro 1 debe existir, ser «cadena creada» y llevar la huella inicial que corresponde a ese identificador de cadena. Una cadena que empiece en otro punto falla.

**Quién verifica, sin saltarse la autorización del Owner.** La plataforma no puede leer la auditoría de un comercio, así que hay dos verificaciones:

| | Automática | Independiente |
|---|---|---|
| Cómo | `guard.verify_chains`, dentro de PostgreSQL. Devuelve solo cadena, último número, huella y discrepancia, **nunca registros** | `pnpm audit:verify`, en Node, que lee las filas y las compara con los checkpoints descargados |
| Credencial | `saas_platform` | Administrador de PostgreSQL, con cuenta personal, o sobre una copia restaurada |
| Cuándo | Una vez al día completa, y antes de cada checkpoint sobre lo nuevo | Antes de producción, cada mes y ante cualquier alerta |
| Límite | Quien controle PostgreSQL puede cambiar la propia función | Es la que tiene valor de prueba |

**Si falla:**

1. El comando termina con error e indica cadena, número y tipo de discrepancia. Se registra y se alerta.
2. Se detiene la publicación de checkpoints, para no dar por buena la alteración. Los anteriores no se tocan.
3. **No se corrige, borra ni recalcula nada.** Se conserva una copia de la base y de los checkpoints como evidencia.
4. El producto sigue funcionando y la cadena sigue creciendo: detenerla permitiría dejar sin servicio a un comercio alterando una fila. Los accesos de soporte sí se detienen: la verificación marca la cadena como «en duda» en `app.audit_chains` y `open_support_access` la rechaza. Solo el administrador de PostgreSQL retira la marca.
5. Una persona investiga comparando con el último checkpoint confirmado y con las copias. Reanudar exige dejar constancia de la causa en un checkpoint nuevo, que conserva el punto de ruptura.

### 6.4 Checkpoint externo

**Por qué no bastan los registros del proceso,** como proponía la revisión 1: se escriben sin esperar confirmación y una caída puede perder justo los últimos. Además, quien controla el servidor puede editarlos. Aquí, en cambio, nada cuenta como protegido hasta leerlo de vuelta en el destino.

**Qué debe cumplir el destino:** estar fuera del servidor de PostgreSQL; permitir a la credencial del servidor **crear, pero no sobrescribir ni borrar**; y permitir leer con otra credencial. Elegirlo implica un proveedor, y P-001 y P-002 no están aprobadas. [PROPOSAL, decisión 12] En local lo simula una carpeta fuera del contenedor.

**Contenido:** número consecutivo, huella del checkpoint anterior, fecha y, para **todas** las cadenas, identificador, último número y última huella. Sin datos personales.

| Paso | Qué ocurre |
|---|---|
| 1. Verificar | Se recalculan los registros posteriores al último checkpoint confirmado. Si no encajan con él, **no se publica** y se alerta: publicar daría por buena una alteración |
| 2. Preparar | En `app.audit_checkpoints` se guarda el contenido exacto como «preparado». `COMMIT` |
| 3. Enviar | Se crea el objeto, con el número como nombre y la condición de que no exista |
| 4. Confirmar | **Se lee de vuelta y se compara su huella.** Una respuesta correcta al envío no basta |
| 5. Anotar | Pasa a «confirmado» |

**Cuándo:** cada 5 minutos, aunque no haya eventos nuevos, y tras suspender, aprobar soporte o aplicar §4.4.

| Situación | Tratamiento |
|---|---|
| Reinicio con uno «preparado» | Se reenvía **el mismo contenido con el mismo número**. Si ya existe y es igual, se confirma. Si es distinto, alerta |
| Destino no disponible | El producto sigue funcionando. Se reintenta, sin preparar otro número. Alerta a los 15 minutos |
| Registros posteriores al último confirmado | **Están en la cadena, pero aún no protegidos.** Quien controle PostgreSQL podría reescribirlos sin dejar rastro. `audit:verify` indica cuántos son |
| Número externo ausente | Alerta: un checkpoint se perdió o se borró |
| El externo va por delante de la base | Base restaurada de una copia, o recortada. Se exige una explicación documentada antes de publicar más |
| Dejan de llegar checkpoints | Debe alertar algo externo al servidor. Depende del destino elegido |

**Qué no se detecta:**

- alterar registros aún no confirmados fuera, unos 5 minutos en condiciones normales;
- registrar datos falsos desde el principio: la cadena prueba que no cambiaron, no que fueran ciertos;
- eventos que nunca se registraron;
- nada, si alguien controla **a la vez** PostgreSQL y el destino externo. Quien controle solo el servidor puede publicar checkpoints falsos a partir de ese momento, pero no cambiar los anteriores.

**La decisión 12 bloquea producción, no 6A.** Sin destino externo, ENT-009 §12.4 solo se cumple en parte.

### 6.5 Operaciones que cruzan `auth` y `app`

Usan credenciales distintas y no comparten transacción: **son escrituras independientes, no una operación atómica.** Puede verse un estado intermedio; lo que se garantiza es que se detecta y se resuelve. Se registran en tres pasos con **un identificador único de operación**:

| Paso | Dónde | Qué ocurre |
|---|---|---|
| 1. Intención | `app` | `guard.begin_account_operation`: estado «pendiente» en `app.account_operations` y registro en la cadena. Si falla, la operación **no se ejecuta** |
| 2. Cambio | `auth` | El cambio y una fila en `auth.operation_results` con ese identificador, **en la misma transacción** |
| 3. Resultado | `app` | `guard.finish_account_operation`: «completada» o «fallida», y su registro |

**Duplicados:** el identificador es clave primaria en ambas tablas. Repetir el paso 2 choca y se revierte; el 1 y el 3 repetidos no hacen nada.

| Estado | Significa |
|---|---|
| Pendiente | Hay intención; no se sabe aún el resultado |
| Completada | El cambio en `auth` se confirmó |
| Fallida | El cambio se rechazó o se revirtió, y se sabe |
| No aplicada | La reconciliación impidió que llegara a aplicarse |
| Desconocida | Solo operaciones de Better Auth interrumpidas |

**Reconciliación:** al arrancar y cada 5 minutos, para las pendientes desde hace más de 5. La API reconcilia las suyas. Las del comando, el propio comando de cuentas, programado en el servidor cada 5 minutos; en 6B, también las de la plataforma. Cada uno tiene ambas credenciales y solo ve sus pendientes.

| Encuentra | Hace |
|---|---|
| Fila en `auth.operation_results` | Anota «completada» |
| Ninguna fila | Inserta una marca «abandonada» con ese identificador y anota «no aplicada». Si el paso 2 siguiera vivo, al intentar insertar la suya chocaría y **se revertiría**. El resultado es exacto, no una suposición |
| Suspensión de usuario | No se abandona: se completa (§4.3) |

**Excepción:** activar el factor y regenerar códigos los ejecuta Better Auth por su cuenta. [CODE] No se puede incluir la fila en su transacción, así que se escribe después. Una caída entre ambas se anota como **«resultado desconocido»**, nunca como completada ni como no aplicada.

No se guarda ninguna contraseña, código, enlace ni correo; solo acción, cuenta, actor, petición y resultado.

La retención depende de O-005. Hasta entonces no se borra nada. Borrar registros antiguos rompería la cadena, así que O-005 deberá definir también cómo se recorta, a partir de un checkpoint confirmado.

## 7. Base de datos

### 7.1 Tablas

| Tabla | Comercio y RLS | Parte |
|---|---|:-:|
| `app.invitations` | Sí | A |
| `app.user_states` | Global | A |
| `app.audit_logs`, `app.audit_chains` | Sí; las filas sin comercio solo las ve `saas_platform` | A |
| `app.audit_checkpoints`, `app.account_operations` | Global | A |
| `auth.operation_results`; columnas `status` en `auth.users` y `confirmed_at` en `auth.sessions` | Sin RLS, como el resto de `auth` | A |
| Columna de versión en `tenants` y `memberships` | — | A |
| `app.platform_admins` | Global. `saas_platform` solo lee. Escribe el comando del servidor, con la credencial del administrador de PostgreSQL | B |
| `app.support_grants`, `app.support_accesses` | Sí | B |
| Columna en `auth.sessions` que separa panel y plataforma | — | B |

Las globales también tienen `ENABLE` y `FORCE`, con políticas solo para los roles indicados.

### 7.2 Roles

| Rol | Cambio |
|---|---|
| `saas_app` | Lee invitaciones (sin la huella), auditoría y, en 6B, solicitudes de soporte de su comercio. **Ninguna escritura.** Ejecuta las funciones de §7.3 que se indican |
| `saas_guard` | **Nuevo** (§1.1). Lee y escribe por columnas en las tablas de §7.1 del esquema `app`; inserta y modifica `memberships` y `tenants`. Sin `DELETE` y sin `auth` |
| `saas_platform` | Nombre aprobado en F1-B4-D5. En 6A solo ejecuta sus funciones; lo usan el comando de cuentas y el publicador de checkpoints. En 6B, además, lee comercios y administradores |
| `saas_support` | Nombre aprobado en F1-B4-D5. Se crea en 6B |
| `saas_auth` | Las columnas y la tabla nuevas de `auth`. Nada en `app` |
| `saas_worker` | Sin cambios |
| `saas_resolver` | Solo lectura, según §7.4 |

### 7.3 Funciones de `guard`

| Parte | Función | Ejecuta |
|:-:|---|---|
| A | `preview_invitation`, `accept_invitation`, `create_invitation`, `revoke_invitation` | `saas_app` |
| A | `change_member`, `update_tenant` (nombre y zona horaria) | `saas_app` |
| A | `record_denial` | `saas_app` |
| A | `begin_account_operation`, `finish_account_operation`, `pending_account_operations` | `saas_app` y `saas_platform`, cada uno con su lista cerrada de acciones |
| A | `set_user_state`, `verify_chains`; preparar y confirmar checkpoints | `saas_platform` |
| B | `create_tenant`, `set_tenant_state` | `saas_platform` |
| B | `request_support`, `open_support_access`, `close_support_access` | `saas_platform` |
| B | `decide_support` | `saas_app` |
| B | `close_support_grant` | `saas_app` y `saas_platform` |

La escritura en la cadena es una función interna que ningún rol de ejecución puede llamar. Así nadie añade registros arbitrarios.

### 7.4 Lectura mínima de `saas_resolver`

**Ninguna escritura.** [PROPOSAL, decisión 5]

| Objeto | Columnas | La usa | Filtro |
|---|---|---|---|
| `app.user_states` | usuario, estado | `enter_as_member`, `memberships_of_user` | El usuario indicado |
| `app.support_grants` (6B) | id, comercio, solicitante, grupos, estado, vencimiento | `enter_as_support` | La autorización del intento |
| `app.support_accesses` (6B) | id, autorización, comercio, grupo, proceso, inicio de la transacción, fecha | `enter_as_support` | El intento indicado |
| `app.invitations` | **Ninguna** | — | Las invitaciones pasan a `guard` |

**Nunca recibe** motivos, correos, huellas ni decisiones.

**Cómo se limita el propósito:** su política de RLS admite todas las filas, como en el bloque 4; lo que lo contiene es que nadie puede asumir ese rol y que sus funciones son una lista cerrada. `enter_as_support` recibe solo intento y usuario, **no un comercio ni un grupo**: ambos salen del registro. Devuelve una fila únicamente si coinciden a la vez intento, autorización vigente, solicitante no suspendido, comercio activo y transacción lectora. El comercio del intento y el de la autorización deben ser el mismo, con clave foránea compuesta. Un intento del comercio A no puede apuntar a una autorización de B (B6-42).

### 7.5 Instalación

Siguen el procedimiento de F1-B4-D11. Aprobar este diseño permite instalarlas **solo en local**.

**Hay que ampliar el instalador.** [CODE] Hoy solo actúa como `saas_resolver` y solo compara el esquema `access` y las funciones con privilegios de `app` y `public`: **una función en `guard` pasaría inadvertida**. Debe instalar cada esquema con su dueño, con un archivo y unas huellas por esquema, y rechazar funciones con privilegios en cualquier otro.

## 8. Rutas

| Ruta | Capacidad |
|---|---|
| `POST /api/v1/auth/select-tenant` | Miembro. Devuelve comercio, rol y capacidades; no autoriza las peticiones siguientes |
| `POST /api/v1/auth/confirm` | Sesión |
| `POST /api/v1/auth/invitations/preview`, `POST …/accept` | Enlace; para aceptar, además, cuenta con el mismo correo |
| `GET`, `PATCH /api/v1/tenants/{id}` | Miembro; configuración |
| `GET …/members`, `PATCH …/members/{id}` | Gestionar miembros |
| `GET`, `POST …/invitations`, `POST …/invitations/{id}/revoke` | Gestionar miembros |
| `GET …/support-requests`, `POST …/{id}/approve`, `reject`, `revoke` (6B) | Gestionar miembros (solo Owner) |
| `GET …/audit-logs` | Consultar auditoría |
| `/api/v1/platform/…` (6B) | Solo en `apps/platform` |

Los `PATCH` exigen la versión leída (`If-Match`) y responden con conflicto si está anticuada (ENT-006 §5.4). El enlace de invitación lleva su secreto tras `#`, para que no llegue a los registros de ningún servidor.

## 9. Orden de trabajo

Dos partes, con revisión, evidencia e integración separadas: [PROPOSAL, decisión 9]

| Parte | Contenido |
|---|---|
| 6A | Permisos, miembros, invitaciones, configuración, suspensión global de usuarios y auditoría |
| 6B | Proceso de plataforma, comercios y soporte |

**Qué deja 6A preparado para 6B, sin construirlo:**

| Contrato | En 6A | En 6B |
|---|---|---|
| Auditoría | Tabla, cadenas, formato de la huella y checkpoints definitivos. Las acciones de 6B se reservan en la lista | Solo añade acciones. No hay segundo mecanismo |
| Suspensión de usuarios | `set_user_state` y comando | La ruta llama a la misma función |
| `saas_platform` | Rol con sus pocas funciones | Se amplía con las de §7.3 |
| Orden de bloqueos e identificador de operación | Definidos y probados | Se reutilizan |

No se crean en 6A `apps/platform`, `saas_support`, ni tablas o funciones de soporte. Hasta 6B, los comercios de prueba los crean las pruebas.

## 10. Decisiones que necesito

**Aprobadas por el usuario (D-KIT-031): 1, 7, 8, 9, 10 y 11; de la 4 y la 5, solo la parte de 6A; de la 12, solo el protocolo. D-KIT-033: 2, 3, 6, 13 y 14, y el resto de la 4 y la 5.** El destino externo de la 12 sigue propuesto. Las 1 a 9 conservan su número.

| # | Decisión | Recomendación | Si no se aprueba | Parte |
|---|---|---|---|:-:|
| 1 | Invitación por enlace que el Owner envía por su cuenta; permite crear la cuenta. Correo sin verificar (§3.1) | Sí, sin abrir a comercios reales hasta P-003 | Cada cuenta la crea alguien con acceso al servidor | A |
| 2 | Plataforma y soporte en un proceso separado de la API pública | Sí | Una API comprometida alcanza también la plataforma | B |
| 3 | La plataforma solo nombra Owner al crear el comercio | Sí | Puede entrar en cualquier comercio sin permiso de su dueño | B |
| 4 | Suspender comercios y usuarios según §4.2 y §4.3 | Sí | No hay forma de detener un abuso | A y B |
| 5 | Ampliar la lectura de `saas_resolver` (§7.4). **Cambia:** ya no lee invitaciones | Sí | Sin suspensión efectiva ni soporte | A y B |
| 6 | Soporte: 1 hora por defecto, 4 como máximo, solo lectura | Sí | Indicar otros valores | B |
| 7 | Auditoría encadenada, por comercio y de plataforma (§6.1 a §6.3) | Sí | Falta otro mecanismo para cumplir ENT-009 §12.4 | A |
| 8 | Confirmación de identidad válida 10 minutos, por sesión (§2.2) | Sí | Se pide en cada operación | A |
| 9 | Dividir el bloque en 6A y 6B | Sí | Una sola revisión, más grande | — |
| 10 | **Nueva.** Rol `saas_guard` y esquema `guard`: única vía de escritura (§1.1) | Sí | Hay que rehacer §3: invitaciones y último Owner vuelven a depender de la API | A |
| 11 | **Nueva.** Estado del usuario también en `app`, consultado en cada operación (§4.3) | Sí | Una operación sensible podría terminar después de la suspensión | A |
| 12 | **Nueva.** Protocolo de checkpoint externo (§6.4). El destino se decide aparte | Sí | Quien controle PostgreSQL puede reescribir la auditoría sin dejar rastro | A; destino, antes de producción |
| 13 | **Nueva.** Procedimiento de emergencia con tres personas (§4.4) | Sí | Un comercio sin Owner no se recupera | B |
| 14 | **Nueva.** Plataforma accesible solo por túnel SSH y con sesiones separadas (§4.1) | Sí | La separación de procesos protege mucho menos | B |

La decisión 1 sustituye «cuentas creadas por comando hasta el bloque 6» (D-KIT-028). No abre el registro público: sin invitación no hay cuenta. La 2 añade `apps/platform` a la lista de módulos de P-020.

### 10.1 Compatibilidad con lo aprobado

Ninguna corrección cambia una decisión aprobada. Estos puntos la amplían o precisan, y por eso se señalan:

| Fuente | Diferencia | Cubierta por |
|---|---|---|
| F1-B4-D5, nombres definitivos | Añade un rol y un esquema | Decisión 10 |
| F1-B4-D11, instalación de funciones | Mismo procedimiento, aplicado a un segundo esquema y dueño | Decisión 10 |
| Bloque 4, §8.1: `saas_platform` «puede modificar `tenants` y `platform_admins`» | Más estricto: solo mediante funciones, y administradores solo por comando | Decisiones 3 y 10 |
| Bloque 4, §8.3: el registro de soporte «lo escribe `saas_platform`» | Lo escribe a través de una función. La garantía es la misma | Decisión 10 |
| Bloque 5, §6.1: tablas y columnas de `auth` | Añade una tabla y tres columnas. Los permisos entre esquemas no cambian | Decisiones 8, 11 y 14 |
| ENT-009 §12.4, detectar alteraciones | Cumplimiento parcial hasta elegir destino externo | Decisión 12 |

### 10.2 Condiciones de 6A

Resultado de la revisión de aceptación, aprobadas con D-KIT-031:

| # | Requisito | Prueba | Límite |
|---|---|---|---|
| C1 | Las funciones de `guard` que cambian datos rechazan todo aislamiento distinto de `READ COMMITTED`: con una imagen antigua, dos Owner que se degradan a la vez podrían dejar cero | B6-06 por SQL directo en `REPEATABLE READ` y `SERIALIZABLE` | Antes del commit de esas funciones |
| C2 | Las funciones del comercio lo toman solo del contexto ya validado, nunca de un parámetro, y fallan si está vacío | Sin contexto, y con una membresía de otro comercio | Antes del commit de esas funciones |
| C3 | Como máximo una operación de estado pendiente por usuario, impuesta por la base: una reactivación antigua no puede anular una suspensión posterior | Intercalar ambas en todos los órdenes y con cortes | Antes de integrar 6A |
| C4 | La base comprueba que el correo es el invitado antes de crear la cuenta | Enlace válido con otro correo: ninguna cuenta nueva | Antes de exponer la ruta |
| C5 | `verify_chains` devuelve la discrepancia como resultado y confirma la marca; el error lo da el comando | La marca persiste vista desde otra conexión | Antes de integrar 6A |

### 10.3 Ajustes de 6B

Resultado de la revisión focalizada previa a 6B, aprobados con D-KIT-033. **Prevalecen sobre §5.1, §7.3 y §7.4 donde difieran:**

| # | Ajuste | Motivo |
|---|---|---|
| A1 | Las políticas de `saas_support` no usan ninguna variable de sesión. Solo abren datos si existe un intento confirmado, vinculado a la transacción lectora, con autorización vigente. Lo resuelve una función de lectura nueva en `access`, con las columnas de §7.4 | `saas_support` podía fijar el contexto por su cuenta y leer sin aprobación ni registro |
| A2 | La plataforma exige identidad confirmada (§2.2) para crear, suspender o reactivar comercios y usuarios, y para pedir soporte | El diseño no lo definía |
| A3 | Dos funciones más en `guard`: estado de las solicitudes propias e intentos sin resultado. No devuelven datos del comercio | Sin ellas no se sabe si una solicitud se aprobó ni se puede anotar «resultado desconocido» |

## 11. Criterios de aceptación

**Los de 6A se han ejecutado:** [evidencia](../evidence/F1-b6a-20261212-miembros-auditoria.md). **Los de 6B siguen en `PENDING`.** Contra PostgreSQL 18, con los roles reales y por las rutas reales. Los de concurrencia fijan el orden de los pasos con conexiones controladas, además de repetirse al azar.

| ID | Parte | Prueba | Resultado esperado |
|---|:-:|---|---|
| B6-01 | A | Matriz completa: cada capacidad con cada rol, comparada con ENT-006 §4.3 | Idéntica; las no declaradas, denegadas |
| B6-02 | A | Cada ruta del bloque con cada rol, sin membresía y en otro comercio | Solo lo permitido; ninguna fila ajena |
| B6-03 | A | Membresía suspendida, revocada o con rol rebajado, con la sesión abierta | Denegada en la operación siguiente; su otro comercio sigue |
| B6-04 | A | Revocar a alguien mientras ejecuta una operación sensible, en ambos órdenes | Si la revocación se confirma antes, la operación se rechaza sin cambios. Si no, la revocación espera a que termine |
| B6-05 | A | Suspender, degradar o revocar al último Owner por la ruta y llamando a la función con `saas_app`; y con `INSERT`, `UPDATE` y `DELETE` directos sobre `memberships` | Por función, `last_owner`; directo, error de permisos. Sin cambios en ambos |
| B6-06 | A | Escenarios 1 a 5 de §3.3, en todos los órdenes y 200 repeticiones | Siempre queda un Owner activo; resultado igual al de la tabla; **cero bloqueos mutuos** en el registro de PostgreSQL |
| B6-07 | A | Invitación vencida, revocada, usada, de otro correo, de comercio suspendido, de un Owner ya expulsado, o para un miembro suspendido | Rechazada con la misma respuesta; ninguna membresía nueva |
| B6-08 | A | Operación sensible sin confirmar la identidad o con la confirmación vencida | Rechazada |
| B6-09 | A | Usuario suspendido, con sesión abierta y al entrar | Denegado en todos los comercios y rutas privadas; al entrar, igual que con contraseña incorrecta |
| B6-10 | B | `saas_platform` inserta o modifica una membresía por SQL directo, o llama a `create_tenant` con un comercio existente | Rechazado por PostgreSQL |
| B6-11 | B | Administrador retirado, sin segundo factor, o usuario corriente en rutas de plataforma; y una sesión del panel usada en la plataforma y al revés | Rechazado; la API pública no tiene esas rutas ni credenciales |
| B6-12 | B | Comercio suspendido y reactivado con sesiones abiertas | Denegado y recuperado en la operación siguiente |
| B6-13 | B | B4-26: soporte sin autorización, vencida, revocada, de otra persona, sin registro, con el registro revertido **o todavía sin confirmar** | Cero filas |
| B6-14 | B | Soporte lee un grupo no autorizado, otro comercio, o intenta escribir | Cero filas o error |
| B6-15 | B | Solicitante que aprueba su propia solicitud siendo también Owner | Rechazado por la función |
| B6-16 | A y B | Cada acción de §6, y la misma con la escritura de auditoría fallando | Un registro con actor, acción, objeto y petición. Si el registro falla, el cambio se revierte |
| B6-17 | A y B | Modificar, borrar o vaciar la auditoría con cada rol y con el dueño de las tablas | Error; ninguna fila cambia |
| B6-18 | A | Como superusuario: cambiar cada columna, borrar en medio, insertar, reordenar, borrar el final, cambiar el registro génesis y borrar una cadena entera | El comando señala la cadena y el primer número afectado en todos los casos |
| B6-19 | A y B | Respuestas, registros y auditoría de todos los flujos | Sin correos, enlaces, contraseñas ni códigos fuera de su entrega prevista; nada en la consola |
| B6-20 | A y B | Permisos efectivos de todos los roles, incluido `saas_guard`, por tabla, columna y función | Iguales a una lista cerrada. `saas_app` sin ninguna escritura en `app`; `saas_guard`, `saas_resolver` y `saas_app` sin nada en `auth` |
| B6-21 | A | Versión anticuada en un `PATCH` | Conflicto, sin cambios |
| B6-22 | A y B | Base nueva y base del bloque 5 con datos | Ambas llegan al mismo esquema |
| B6-23 | A | Con una invitación válida sin aceptar: usar cada ruta del comercio y `enter_as_member`. Y dentro de la transacción de aceptación, antes y después de la función: leer comercios, miembros, integraciones, invitaciones y auditoría con `saas_app` | Rutas y entrada, denegadas; lecturas, cero filas; `app.tenant_id` vacío en todo momento. Tras confirmar, la petición siguiente sí entra |
| B6-24 | A | 20 aceptaciones simultáneas del mismo enlace, con la misma cuenta y con varias; y la conexión cortada en cada paso | Una sola membresía y una invitación consumida, o ninguna de las dos. Nunca una sin la otra |
| B6-25 | A | Repetir una operación con el mismo identificador, también tras perder la conexión al confirmar; y provocar un bloqueo mutuo artificial | Un solo efecto y un solo registro; el reintento termina bien. **Corrección posterior (D-KIT-055):** si al repetir ya no tiene autorización vigente, también quien se degradó a sí mismo, recibe `GD003` y no el resultado (decisión 8 de F1-B9). **D-KIT-056:** la repetición de una aceptación de invitación devuelve `true` solo si el usuario, su membresía y el comercio siguen activos; si no, `false`, sin escribir |
| B6-26 | A | Suspensión contra operación sensible, en ambos órdenes; entre la autenticación y la entrada al comercio; y dos cuentas que se suspenden entre sí | Ninguna operación sensible se confirma después de la suspensión; la que aún no entró se deniega; sin bloqueo mutuo |
| B6-27 | A | Iniciar sesión a la vez que se suspende; cortar el proceso entre cada paso de suspender y reactivar; reactivar | Ninguna sesión sirve mientras esté suspendido. Tras cada corte sigue bloqueado. Las sesiones anteriores no reviven al reactivar |
| B6-28 | A | 50 escrituras simultáneas en una cadena, con una parte revertida, y en varias cadenas a la vez | Números consecutivos sin huecos ni repetidos; verificación correcta; sin bloqueo mutuo |
| B6-29 | B | Usar un intento de soporte en otra transacción, en otra conexión, por segunda vez o pasados 30 segundos | Cero filas |
| B6-30 | B | Detener PostgreSQL de forma brusca justo tras confirmar el intento; y hacer fallar la lectura, el resultado y cada conexión | El intento sigue ahí tras arrancar. Sin resultado registrado no se entregan datos; a los 5 minutos figura «resultado desconocido» |
| B6-31 | B | Intentar el registro de soporte con `synchronous_commit` desactivado en la sesión, y con `fsync` desactivado en el servidor | En el primer caso se confirma igualmente de forma síncrona; en el segundo se rechaza |
| B6-32 | A | Casos fijos de la huella en PostgreSQL y en Node: nulos, vacíos, acentos, comas y dos puntos dentro del texto, y fechas con microsegundos | Huellas idénticas; nulo y vacío, distintas |
| B6-33 | A | Como superusuario, borrar el final y ajustar la tabla de cadenas, o recalcular la cadena completa, antes y después de un checkpoint confirmado | Después: detectado. Antes: **no detectado**, y el comando indica esos registros como no confirmados fuera |
| B6-34 | A | Checkpoint: reinicio en cada paso, destino caído, respuesta perdida, contenido externo distinto, número ausente y base restaurada | Nunca dos contenidos para un número; se recupera solo en los tres primeros y alerta en los demás |
| B6-35 | A | Publicar un checkpoint tras alterar registros ya confirmados fuera | No se publica y alerta |
| B6-36 | A | Confirmar en una sesión y operar desde otra de la misma cuenta, y desde otra cuenta; enviar el dato desde el cliente; cuenta con factor sin código | Rechazado en todos los casos |
| B6-37 | A | Confirmación tras cada hecho de la tabla de §2.2, a los 9 y a los 11 minutos, y a la vez que un cambio de contraseña | Invalidada en cada hecho; válida a los 9 y vencida a los 11; nunca queda confirmada con la contraseña anterior |
| B6-38 | A | Cortar cada operación entre `auth` y `app` en cada paso; reconciliar mientras el paso 2 sigue abierto; repetir pasos | Completada o no aplicada, y coincide con el estado real. Solo las de Better Auth pueden quedar «desconocidas». Ningún efecto doble |
| B6-39 | A | Instalar una función con privilegios no revisada en `guard` y en un esquema cualquiera | La comprobación la detecta |
| B6-40 | B | Desde fuera del servidor, llegar al puerto de la plataforma; buscar credenciales de plataforma en el entorno de la API y del worker; arrancar cada proceso con una credencial ajena | Sin conexión; ninguna; el proceso no arranca |
| B6-41 | A | Cuenta creada por invitación | `email_verified` sigue en falso y ninguna respuesta la presenta como verificada |
| B6-42 | A y B | Actuando como `saas_resolver`: leer columnas fuera de §7.4, invitaciones y `auth`, y escribir. Y `enter_as_support` con un intento de A y autorización de B, o con un usuario distinto | Error de permisos en lo primero; clave foránea o cero filas en lo segundo |
| B6-43 | A y B | Verificación automática e independiente con una discrepancia; y la salida de la automática con `saas_platform` | Ambas terminan con error y señalan lo mismo; ningún registro cambia; la cadena queda en duda, no se publica ningún checkpoint y, en 6B, soporte queda detenido. La salida no contiene registros del comercio |
| B6-44 | B | `saas_platform` intenta aprobar una solicitud o cambiar sus grupos o plazo; `saas_support` intenta registrar un intento o ampliar su autorización | Error de permisos |

**Comprobar las propias pruebas.** Cada uno de estos defectos debe hacer fallar al menos una: quitar la capacidad, el bloqueo del comercio, el de la membresía, la regla del último Owner, la comprobación del correo invitado y la del Owner que invitó; fijar el contexto al aceptar; invertir dos bloqueos; quitar el estado del usuario en `auth`, en `app` y su bloqueo; dar `UPDATE` de membresías a `saas_app`; quitar el registro previo de soporte, la transacción lectora vinculada, el vencimiento y la activación de `synchronous_commit`; omitir un campo de la huella; no verificar antes de publicar; dar por confirmado un checkpoint sin leerlo; no borrar la confirmación al cambiar la contraseña; y quitar la marca «abandonada».

## 12. Riesgos residuales

| Riesgo | Gravedad | Tratamiento |
|---|:-:|---|
| Quien administra el servidor puede tomar la cuenta de un Owner con el comando | Alta | Solo en servidor y auditado. No se impide |
| Control de PostgreSQL: puede reescribir la auditoría no confirmada fuera | Alta | Checkpoints cada 5 minutos. Con control de ambos sistemas, sin protección |
| Sin destino externo elegido, nada de lo anterior se detecta de forma fiable | Alta | Decisión 12; bloquea producción |
| SQL arbitrario en `saas_app`: puede actuar en nombre de otra cuenta | Alta | Riesgo 1 del bloque 4, con sus nueve condiciones. Las reglas de `guard` se mantienen y queda auditado, a nombre de la víctima |
| Error en una función de `guard`: escribe en todos los comercios | Alta | Pocas funciones, revisión humana, huellas e instalación controlada |
| API pública comprometida: puede falsificar sesiones de administradores | Alta | El túnel es la barrera (§4.1) |
| Cuenta creada con el correo de otra persona | Alta para comercios reales | Sin resolver hasta P-003; no abrir antes |
| Sin Owner disponible no hay soporte ni recuperación ordinaria | Media | Consecuencia de D7 y de la decisión 3; §4.4 exige tres personas |
| Único Owner suspendido: comercio sin administración | Media | Aviso al suspender |
| Los cambios de miembros de un comercio van uno a uno, y la cadena de plataforma es común | Baja | Pocas operaciones. Sin medir |
| Confirmación de identidad exigida solo por el código | Media | B6-08, B6-36 y B6-37 |
| Resultado «desconocido» al activar el factor si el proceso cae | Baja | Se registra como tal |

## 13. Historial

| Revisión | Fecha | Cambio |
|---|---|---|
| 1 | 2026-12-12 | Propuesta inicial |
| 2 | 2026-12-12 | Corrección de la auditoría B6-H1 a B6-H5 y de seis ajustes. Decisiones 10 a 14 y criterios B6-23 a B6-44 añadidos. Incluye la lista de corrección focalizada recibida el mismo día |

| Hallazgo | Causa | Corrección | Sección | Criterios | Límite que queda |
|---|---|---|---|---|---|
| B6-H1. Contexto normal antes de ser miembro | La aceptación reutilizaba `app.tenant_id` y repartía el trabajo entre función y API | Una función atómica que no fija contexto | 1.1, 3.1 | 07, 23, 24 | La cuenta que acepta no prueba quién es la persona |
| B6-H2. Orden de bloqueos invertido | El disparador bloqueaba el comercio después de la membresía | Sin escritura directa; funciones con orden único | 2.1, 3.2 a 3.4 | 04 a 06, 25 | Un administrador de PostgreSQL puede saltárselo |
| B6-H3. Cadena sin especificar | Faltaban orden, formato y destino externo | Cadenas, huella, verificación y checkpoints definidos | 6.1 a 6.4 | 17, 18, 28, 32 a 35, 43 | Lo no confirmado fuera, y quien controle ambos sistemas |
| B6-H4. Suspensión incompleta | Estado solo en `auth`, leído en otra conexión | Dos barreras; la de `app`, dentro de la operación | 4.3 | 09, 26, 27 | Una operación no sensible ya iniciada puede terminar |
| B6-H5. Registro de soporte ambiguo | No decía qué transacción lo confirmaba | Intento confirmado con otra credencial y vinculado a la transacción lectora | 5.1 | 13, 29 a 31, 44 | Varias lecturas dentro de la transacción autorizada |
| Correo sin verificar | Se trataba como un riesgo menor | Límites y compatibilidad con P-003 | 3.1 | 41 | Usurpación posible hasta P-003 |
| Confirmación de identidad | Sin definir a qué se asociaba | Por sesión, con invalidaciones | 2.2 | 36, 37 | La exige el código |
| Proceso separado | Se daba por suficiente | Red, credenciales y riesgos restantes | 4.1 | 11, 40 | `auth` y servidor compartidos |
| Recuperación del Owner | «Intervención del administrador», sin más | Procedimiento de emergencia | 4.4 | — (no automatizable) | Necesita tres personas |
| `saas_resolver` | Columnas sin enumerar | Lista cerrada; ya no lee invitaciones | 7.4 | 14, 20, 42 | Depende de que sus funciones sean correctas |
| `auth` y `app` | Intención y resultado sin correlación | Tres pasos y reconciliación exacta | 6.5 | 38 | «Desconocida» en operaciones de Better Auth |

**Incertidumbres técnicas, por probar antes de darlas por buenas:**

| Punto | Estado |
|---|---|
| Vincular el intento de soporte a la transacción por proceso y hora de inicio | Comprobado en 6B: B6-13 y B6-29 |
| Que la función pueda activar `synchronous_commit` para toda la transacción | Comprobado en 6B, también tras una caída brusca: B6-30 y B6-31 |
| Ausencia de bloqueos mutuos con las claves foráneas hacia `auth.users` | Ninguno en B6-06, B6-26 y B6-28. No es una demostración |
| Que Better Auth acepte las columnas nuevas sin declararlas | Comprobado: B5-02 y B6-37 |
| Servicio externo que permita crear sin sobrescribir ni borrar | No se ha evaluado ningún proveedor |

## 14. Elecciones de implementación de 6A

**Aprobadas por el usuario (D-KIT-032).** Aparecieron al implementar. No cambian ninguna decisión anterior.

| # | Elección | Motivo |
|---|---|---|
| 1 | Dos capacidades que ENT-006 no nombra: ver los datos básicos del comercio, para cualquier miembro, y ver a los miembros, solo Owner | La matriz une «gestionar» y consultar; consultar no pide confirmar la identidad |
| 2 | Función nueva `guard.begin_invited_account`, fuera de la lista de §7.3. Admite diez intentos por invitación | Es la forma de cumplir C4. Sin tope, quien tenga el enlace llenaría la auditoría |
| 3 | Las denegaciones tienen un segundo tope: diez por persona y hora | Con identificadores al azar, el tope por comercio no limitaba nada |
| 4 | Una sola respuesta cuando una invitación no vale, el correo no coincide o ya tiene cuenta | No revela el motivo |
| 5 | Crear la cuenta invitada no inicia sesión: la persona entra después | Evita una tercera operación que pueda quedar a medias |
| 6 | La API entrega el secreto de la invitación, no el enlace completo. El panel lo pondrá tras `#` | La dirección del panel aún no existe |
| 7 | Una reactivación interrumpida se resuelve suspendiendo de nuevo, con una operación que la sustituye | Es lo que garantiza C3 sin suponer en qué punto se cortó |
| 8 | Los motivos de suspensión no admiten `@` | Un correo en la auditoría no se puede borrar |
| 9 | `confirmed_at` no se declara a Better Auth, en lugar de fijarla en vacío en el gancho (§2.2) | Lo que no conoce no puede copiarlo a otra sesión |
| 10 | Activar el segundo factor también tiene espera por códigos fallidos | Cada intento deja dos registros de auditoría |

**Límites que quedan:**

- Un Owner que conserve el enlace puede probar a crear la cuenta del correo invitado. Si no se crea, deduce que ese correo ya tenía una. La elección 4 no lo evita.
- Ni el publicador de checkpoints ni `pnpm auth:account reconcile` se ejecutan solos: hay que programarlos en el servidor. La API sí reconcilia lo suyo.

## 15. Elecciones de implementación de 6B

**Aprobadas por el usuario (D-KIT-035).** Aparecieron al implementar. No cambian ninguna decisión aprobada.

| # | Elección | Motivo |
|---|---|---|
| 1 | Paquete nuevo `packages/http`, con lo que comparten la API y la plataforma: errores, sesiones, origen, configuración y arranque | Dos copias de controles de seguridad acabarían siendo distintas |
| 2 | Crear la cuenta y crear el comercio son dos rutas. La contraseña se entrega al crear la cuenta | Si el comercio fallara, la contraseña, que se muestra una sola vez, se perdería |
| 3 | El segundo factor se activa en el panel. La plataforma no tiene esa ruta | Menos operaciones en el proceso con más privilegios |
| 4 | La plataforma solo admite orígenes del propio equipo, el extremo local del túnel. Ni la dirección ni los orígenes pueden abrirse por configuración | Un error de configuración no debe publicarla |
| 5 | Una solicitud de soporte abierta por persona y comercio | Insistir no debe llenar la bandeja del Owner |
| 6 | Suspender un comercio cierra sus solicitudes y accesos de soporte. Reactivarlo no los devuelve | Reactivar no debe restaurar privilegios |
| 7 | Desde la plataforma, crear una cuenta también exige motivo. Lo comprueba la base | Toda acción administrativa lleva motivo |
| 8 | El Owner ve el nombre de quien pide soporte, pero no su correo | Debe saber a quién autoriza |
| 9 | Las sesiones llevan en la base para qué proceso valen, y cada proceso usa cookies con otro nombre. Las sesiones anteriores son del panel | Una sesión robada en el panel no sirve en la plataforma |
| 10 | Una consulta de soporte que alcanza el límite de filas lo indica | Un resultado cortado en silencio llevaría a conclusiones falsas |
| 11 | El comando para nombrar y retirar administradores usa la credencial del administrador de PostgreSQL | Ninguna credencial de ejecución puede hacerlo |

**Límites que quedan:**

- El administrador ve la contraseña inicial del Owner. Nada obliga todavía a cambiarla.
- Quien pide soporte podría aprobarlo con una segunda cuenta que sea Owner de ese comercio. La base compara cuentas, no personas.
- `apps/platform` comprometido puede tomar la cuenta de un Owner a través de `auth`, y hacer pasar sus operaciones de cuenta por las del comando del servidor, sin actor. También puede restablecer contraseñas de ese modo.
- El registro previo depende de la configuración del servidor. Un `saas_platform` comprometido podría desactivar la confirmación síncrona después de que la función la active.
- Una lectura ya iniciada termina, hasta 30 segundos como máximo. Retirar a un administrador impide lecturas nuevas, pero no cierra sus autorizaciones: vencen por sí solas, en 4 horas como máximo.
- Las consultas denegadas constan en el registro del proceso, no en la auditoría. Solo se auditan los intentos que pasan la comprobación.
- Fuera de desarrollo, las cookies exigen conexión segura y el túnel termina en `http://localhost`. [INFERENCE] Chrome y Firefox lo aceptan; Safari no. Sin probar en ningún navegador.
