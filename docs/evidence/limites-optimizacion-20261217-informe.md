# ¿Queda algo que optimizar en las pruebas? Medición de las palancas restantes

Fecha: 2026-12-17. Petición del usuario: investigar cómo se procesan las pruebas, su orden, las consultas y el uso de Docker, y ver si la potencia sobrante se puede aprovechar de forma segura sin perder calidad. Registros en [limites-optimizacion-20261217/](limites-optimizacion-20261217/).

Entorno: Windows 11, Node 26.15.0, Docker Desktop (WSL2, 8 CPU). Copia limpia de `c720ee9`. Contenedores propios y desechables (`saas-opt-q*`, `saas-test-qcount-*`).

## 1. Punto de partida

[TEST-RESULT] Con tres trabajadores ([informe](three-workers-20261217-informe.md)) el cierre tarda 18,8 min. Docker usa de media un 88 % de una CPU de 8, y menos de 1 GiB de memoria.

## 2. Mediciones

### 2.1 Latencia por consulta (`01-latencia.txt`)

[TEST-RESULT]

| Camino | Tiempo |
|---|---|
| Desde otro contenedor, por la red de Docker | 0,14 ms por consulta |
| Desde Windows, por el puerto publicado (como hoy) | 0,64 ms por consulta (mediana 0,62; p90 0,70) |
| Conexión nueva desde Windows | 9 ms |
| `docker exec … psql`, 10 veces | 245 ms de mediana |

Cruzar de Windows a Docker cuesta unos 0,5 ms por consulta.

La medición dentro del contenedor, con pgbench por el socket Unix, no dejó salida (`01-latencia.txt`). No hizo falta: la comparación útil es la de la red de Docker frente al puerto publicado.

### 2.2 Consultas de una pasada (`02`, `03`)

[TEST-RESULT] Una pasada de los 31 archivos del contenedor compartido (600 pruebas), contada con `pg_stat_statements`:

| | Consultas | Tiempo de ejecución en PostgreSQL |
|---|---|---|
| De primer nivel, las que envía Node | 88 931 | 135 s |
| Anidadas, dentro de las funciones | 181 150 | 184 s |

[INFERENCE] El salto de Windows a Docker suma, en total:
- consultas: 88 931 × 0,5 ms ≈ 44 s de espera por pasada, repartidos entre los trabajadores, es decir, unos 15 s de pared con tres;
- conexiones nuevas: unos segundos más.

### 2.3 Procesos frente a hilos en Vitest (`04-procesos-e-hilos.txt`)

[TEST-RESULT]

| | Procesos | Hilos |
|---|---|---|
| Arranque de una corrida corta, mediana de 10 | 545 ms | 504 ms |
| Pasadas completas de `test:db`, en orden procesos → hilos → procesos | 213 s y 214 s | 212 s |
| Resultado de las pasadas | 726/726 | 726/726, sin diferencias de pruebas |

### 2.4 Orden de los archivos con tres trabajadores

[TEST-RESULT] Sobre los informes del cierre con tres:

| Pasada | Tiempo de pared | Suma de los archivos / 3 | Arranque |
|---|---|---|---|
| 1.ª, sin historial de duraciones | 166 s | 127 s | 10 s |
| 2.ª, con historial | 156 s | 128 s | 7 s |
| 3.ª, la base de `pnpm defects` | 154 s | 131 s | 1 s |

La diferencia con el ideal viene de:
- el arranque de los contenedores;
- el paso de un archivo a otro;
- el archivo más largo, `functions-install`, de 44 s.

El orden solo influye en la primera pasada, en unos 10 s.

## 3. Palancas evaluadas

| Palanca | Ahorro medido o acotado | Decisión |
|---|---|---|
| Tres trabajadores | −22 % del cierre (24,0 → 18,8 min) | **Adoptar** (D-KIT-102, PR propio) |
| Hilos en vez de procesos en Vitest | 0–2 s por pasada | **Descartada**: no gana nada |
| Ejecutar las pruebas dentro de Linux para evitar el salto de Windows a Docker | [INFERENCE] como mucho unos 15 s por pasada, y algo en los casos | **Descartada**: necesita el socket de Docker dentro de un contenedor (para `killAndRestart` y los contenedores aislados) y cambia el entorno, a cambio de 1–2 min por cierre |
| Comprobaciones de `pnpm defects` con una conexión directa en vez de `docker exec` | [INFERENCE] unos 30–40 s por cierre con tres trabajadores. Se reparte en paralelo entre 4 contenedores, de 245 ms cada uno, y a eso se suman `docker ps` y `git status` | **No por ahora**: menos de 1 min, y toca el ejecutor revisado |
| Ordenar los archivos de más largo a más corto en una copia limpia | ~10 s, solo en la 1.ª pasada | **Descartada** |
| Compartir módulos entre archivos (`isolate: false`) | [INFERENCE] menos de 1 min | **Descartada**: un archivo podría depender de lo que dejó otro |
| Afinar PostgreSQL (`full_page_writes`, `fsync`) | sin ganancia (P0) | **Descartada** (P0, §2.1 del plan) |

## 4. Conclusión

- [INFERENCE] **Con tres trabajadores se llega al límite práctico.**
  - Lo que queda son mejoras de menos de 1 min cada una. Juntas, de 1 a 2 min por cierre, a cambio de tocar el ejecutor o el entorno.
  - El estado de la máquina hace variar un mismo cierre entre 24 y 28 min en la misma noche. Esa variación es mayor que todo lo que queda.
- [INFERENCE] **El tiempo restante ya no es de la máquina.** Sale sobre todo de:
  - pruebas que esperan a propósito, como las de concurrencia y bloqueos;
  - el trabajo de PostgreSQL;
  - el número de casos de defectos.

  Bajarlo exigiría reducir intensidad, pasadas o casos, y eso rebaja la calidad fijada.
- Lo que hará crecer el cierre en la Fase 2 son las pruebas y los casos nuevos. El nivel N2 absorbe el día a día y N3 tiene margen: 18,8 min frente a un presupuesto de 45 min.
