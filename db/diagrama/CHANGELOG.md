# Historial del modelo de datos

Cada implementación que toque la base de datos agrega aquí una entrada,
actualiza `er.mmd` y regenera `er.png` (ver `README.md` de esta carpeta). Los
scripts son forward-only: no se edita uno ya aplicado.

## v1 — HU07 (acceso del acudiente) + HU12 (acceso del personal por rol) + HU14 (activación y sesiones)

Script: `db/migrations/001_hu07_hu12_autenticacion.sql`

El nombre del script solo nombra HU07 y HU12, pero también crea las tablas de
**HU14**: `token_correo` sostiene la activación de la cuenta y `sesion` con
`refresh_token` sostienen el ciclo de la sesión. El archivo no se renombra
porque es forward-only y ya está aplicado.

**Siete tablas**, separadas por responsabilidad:

| Tabla | Para qué |
|---|---|
| `usuario` | Quién es la persona: documento, nombre, contacto, rol y estado |
| `credencial` | 1:1 con usuario. Lo que cambia al entrar: hash, intentos fallidos, bloqueo, último ingreso |
| `sesion` | Una fila por inicio de sesión (HU14-E4). Es la familia de refresh tokens y es lo que se revoca (HU12-E3 al desactivar, HU14-E6 al cerrar sesión) |
| `refresh_token` | Los tokens que rotan dentro de una sesión (contrato `RefreshTokenStore`, HU14-E4; el reúso dispara HU14-E5) |
| `token_correo` | Enlaces de activación (HU14-E1, HU14-E2) y de recuperación (HU07-E6, HU07-E7, HU07-E8), con el contrato `EmailTokenStore` |
| `intento_login` | Bitácora de intentos de ingreso con su motivo real (HU07-E2); alimenta la regla de los cinco intentos (HU07-E3) |
| `auditoria` | Bitácora institucional inmutable (RNF-04). Hoy solo se escribe: leerla es HU10 y está pendiente |

**Otros objetos**: cuatro triggers que impiden `UPDATE` y `DELETE` sobre las dos
bitácoras (RNF-04).

**Decisiones de modelado que conviene no deshacer sin discutirlo**

- Los catálogos fijos (tipo de documento, rol) son **ENUM, no tablas**: son datos
  técnicos del sistema, no información que la institución administre.
- `usuario` guarda solo información de la persona. Todo lo que cambia al iniciar
  sesión vive en `credencial`.
- No existe una columna "debe cambiar la contraseña": es deducible del estado.
  Toda cuenta se activa por enlace, así que el usuario final nunca recibe una
  contraseña ajena que deba cambiar después.
- Se revoca la **sesión**, no los tokens: un refresh que llegue después de
  revocar nace apuntando a una sesión revocada, así que tampoco sirve.

## v2 — HU01 (gestionar estudiantes y acudientes titulares)

Script: `db/migrations/002_hu01_estudiantes.sql`

**Cuatro tablas**, separadas por responsabilidad:

| Tabla | Para qué |
|---|---|
| `grupo` | El curso de preescolar, su jornada, su hora de salida y su docente titular |
| `estudiante` | Quién es el menor. No tiene cuenta: un niño de preescolar no inicia sesión |
| `acudiente_estudiante` | Quién responde por el menor, con qué parentesco y si es el titular |
| `autorizacion_tratamiento_datos` | La constancia de la Ley 1581 de 2012, con su versión del aviso |

**Otros objetos**: la columna generada `acudiente_estudiante.titular_unico`
(`PERSISTENT`) y su índice único `uq_titular_por_estudiante`.

**Decisiones de modelado que conviene no deshacer sin discutirlo**

- **El vínculo es una tabla, no una columna `acudiente_id` en `estudiante`.** Un
  menor puede tener más de un adulto responsable (HU03 autoriza terceros, HU05
  restringe a uno en particular) y un acudiente puede tener varios hijos en la
  institución. Una columna obligaría a duplicar la cuenta por cada hermano; con
  la tabla, un segundo hijo reutiliza la cuenta que ya existe.
- **Un solo titular por estudiante lo garantiza la base de datos**, no el código:
  `titular_unico` vale `estudiante_id` cuando la fila es la titular y NULL
  cuando no, y el índice único admite cualquier cantidad de NULL pero un solo
  valor por estudiante.
- **El consentimiento es una tabla con historial, no un booleano.** La ley exige
  poder demostrar cuándo y quién autorizó, y la autorización es revocable: hay
  que conservar lo que se aceptó, no sobrescribirlo. `version_aviso` la estampa
  el servidor, no el formulario.
- **`estudiante.actualizado_por` duplica a propósito lo que ya está en
  `auditoria`.** HU01.2-E2 exige mostrar en la ficha la fecha y el usuario del
  último cambio, y HU01.3-E1 es quien la escribe; resolverlo con un JOIN a la
  bitácora en cada consulta sería un escaneo. La bitácora sigue siendo el rastro
  completo e inmutable.
- **`acudiente_estudiante.estado` es del vínculo, no de la cuenta.** INACTIVO
  significa que ese adulto ya no responde por ese menor, y desvincularlo es
  HU01.3-E4; desactivar la cuenta de la persona es otra cosa, es HU13.4-E1 y
  vive en `usuario.estado`.
- El código no vincula como acudiente el documento de un `DOCENTE` o
  `ADMINISTRATIVO`: responde 409. Es el caso de «varios roles por persona» que
  queda listado abajo; cuando la institución lo pida, ese rechazo es lo que hay
  que levantar.

## Posibles cambios futuros (opciones, no deudas)

- **Panel granular de permisos.** Si la institución necesita administrar permisos
  por cargo (por ejemplo, que solo rectoría exporte el reporte oficial de HU10-E4,
  con el control de acceso por rol de HU10-E5,
  o separar coordinación de secretaría), el camino es agregar `rol`, `permiso` y
  `rol_permiso` en una migración posterior y migrar el ENUM `usuario.rol` a una
  llave foránea. Hoy serían tablas sin requisito que las pida.
- **Varios roles por persona.** Si aparece el caso de una docente que además es
  acudiente de su propio hijo, se agrega `usuario_rol` y el ENUM pasa a ser el
  rol principal.

## Columnas que ya existen y cuya operación todavía no

No son columnas muertas: son columnas a la espera de su historia. Conviene
saberlo antes de darlas por rotas o por sobrantes.

| Columna | Qué falta | Historia |
|---|---|---|
| `grupo.docente_id` | Ningún archivo de `src/` la lee ni la escribe, y no está en la interfaz `Grupo`: la API no la expone | HU13.5-E1, pendiente |
| `grupo.hora_salida` | Se expone en `GET /grupos`, pero no hay endpoint que la modifique | HU11.1-E1, pendiente |
| `autorizacion_tratamiento_datos.revocado_en` | Se lee y se expone como `AutorizacionDatos.revocadoEn`, pero nada la escribe: siempre `null`. Revocar es un derecho de la Ley 1581 de 2012 y **ninguna historia tiene el escenario** | sin historia (X-9) |
| `auditoria` entera | Se escribe desde trece puntos y no hay un solo `SELECT` sobre ella en `src/` | HU10, pendiente |

## Pendiente en las próximas HU

- **HU02/HU03**: `pase_qr`, `autorizacion_tercero`, `tercero`.
- **HU04**: `entrega` (bitácora de entregas).
- **HU05/HU06**: `restriccion_custodia`, `soporte_legal`, `incidente_seguridad`.
- **HU08**: `excepcion_retiro`. **HU09**: `excusa_medica`. **HU11**: `cambio_hora_salida`.
