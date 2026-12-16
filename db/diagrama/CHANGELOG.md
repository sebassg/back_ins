# Historial del modelo de datos

Cada implementación que toque la base de datos agrega aquí una entrada,
actualiza `er.mmd` y regenera `er.png` (ver `README.md` de esta carpeta). Los
scripts son forward-only: no se edita uno ya aplicado.

## v1 — HU12 (acceso del acudiente) + HU27 (acceso del personal por rol) + HU33 (activación y sesiones)

Script: `db/migrations/001_hu07_hu12_autenticacion.sql`

El nombre del script nombra HU07 y HU12 —numeración del V1, en la que HU07 era el
acceso del acudiente y hoy es *registrar restricción*—; sus tablas son de HU12 y HU27,
y también crea las de
**HU33**: `token_correo` sostiene la activación de la cuenta y `sesion` con
`refresh_token` sostienen el ciclo de la sesión. El archivo no se renombra
porque es forward-only y ya está aplicado.

**Siete tablas**, separadas por responsabilidad:

| Tabla | Para qué |
|---|---|
| `usuario` | Quién es la persona: documento, nombre, contacto, rol y estado |
| `credencial` | 1:1 con usuario. Lo que cambia al entrar: hash, intentos fallidos, bloqueo, último ingreso |
| `sesion` | Una fila por inicio de sesión (HU33-E4). Es la familia de refresh tokens y es lo que se revoca (HU27-E3 al desactivar, HU33-E6 al cerrar sesión) |
| `refresh_token` | Los tokens que rotan dentro de una sesión (contrato `RefreshTokenStore`, HU33-E4; el reúso dispara HU33-E5) |
| `token_correo` | Enlaces de activación (HU33-E1, HU33-E2) y de recuperación (HU12-E6, HU12-E7, HU12-E8), con el contrato `EmailTokenStore` |
| `intento_login` | Bitácora de intentos de ingreso con su motivo real (HU12-E2); alimenta la regla de los cinco intentos (HU12-E3) |
| `auditoria` | Bitácora institucional inmutable (RNF-04). Hoy solo se escribe: leerla es HU22 y está pendiente |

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

## v2 — EP01 (gestionar estudiantes y acudientes titulares)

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
  menor puede tener más de un adulto responsable (HU05 autoriza terceros, EP02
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
  `auditoria`.** HU02-E2 exige mostrar en la ficha la fecha y el usuario del
  último cambio, y HU03-E1 es quien la escribe; resolverlo con un JOIN a la
  bitácora en cada consulta sería un escaneo. La bitácora sigue siendo el rastro
  completo e inmutable.
- **`acudiente_estudiante.estado` es del vínculo, no de la cuenta.** INACTIVO
  significa que ese adulto ya no responde por ese menor, y desvincularlo es
  HU03-E4; desactivar la cuenta de la persona es otra cosa, es HU31-E1 y
  vive en `usuario.estado`.
- El código no vincula como acudiente el documento de un `DOCENTE` o
  `ADMINISTRATIVO`: responde 409. Es el caso de «varios roles por persona» que
  queda listado abajo; cuando la institución lo pida, ese rechazo es lo que hay
  que levantar.

## Posibles cambios futuros (opciones, no deudas)

- **Panel granular de permisos.** Si la institución necesita administrar permisos
  por cargo (por ejemplo, que solo rectoría exporte el reporte oficial de HU22-E4,
  con el control de acceso por rol de HU22-E5,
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
| `autorizacion_tratamiento_datos.revocado_en` | Se lee y se expone como `AutorizacionDatos.revocadoEn`, pero nada la escribe: siempre `null`. Revocar es un derecho de la Ley 1581 de 2012 y **ninguna historia tiene el escenario** | sin historia (X-9) |
| `auditoria` entera | Se escribe desde muchos puntos y solo se lee en el historial de un grupo (`GruposRepository.historial`, HU38-E5); la bitácora y los reportes son HU22 | HU22, pendiente |

## v3 — HU28 (crear una cuenta de personal con su rol)

Script: `db/migrations/003_hu28_cuentas_personal.sql`

**Sin tablas nuevas.** Agrega a `usuario` la columna `usuario_institucional`
(`VARCHAR(20)`, collation binaria, `NULL` para los acudientes) y su llave única
`uq_usuario_institucional`. Es el identificador con el que el personal entra por
la misma puerta que el acudiente (HU28-E2): por eso la aplicación lo guarda en
minúsculas, exige al menos una letra y no deja que coincida con el número de
documento de otra persona.

El script es idempotente (`ADD COLUMN IF NOT EXISTS`, `ADD UNIQUE KEY IF NOT
EXISTS`): `install.sh` aplica todas las migraciones en cada arranque.

## v4 — HU36 a HU38 (grupos con horario semanal) y HU32 (docente titular)

Script: `db/migrations/004_hu36_grupos_horario.sql`

**Una tabla nueva**, `grupo_horario`: una fila por grupo, día de la semana y
vigencia. Un grupo ya no tiene una sola hora de salida sino una por día de clase
(HU36-E1, RN-S55), y el horario es **versionado** porque HU38-E2 hace regir el
nuevo desde mañana sin tocar hoy ni los días pasados: el cambio cierra el
vigente con `vigente_hasta = hoy` e inserta el nuevo con `vigente_desde =
mañana`. Así la hora de cualquier fecha pasada se reconstruye (RN-S54) y nada se
borra, salvo un horario programado que nunca llegó a regir porque se volvió a
cambiar el mismo día (el historial de `auditoria` conserva los dos cambios).

**Cambios en `grupo`**:

- `creado_por` (FK a `usuario`, `NULL` en los grupos de la semilla): quién creó
  el grupo (HU36-E1).
- `docente_id` pasa a admitir `NULL`: un grupo puede no tener titular todavía.
  Que sea una cuenta DOCENTE activa lo valida la aplicación (HU32-E2).
- `hora_salida` se conserva como **hora de referencia** —la más frecuente del
  horario vigente— para el selector de grupo de HU01, que ya la lee. La hora de
  un día concreto sale de `grupo_horario`, no de esta columna.

La migración da a los grupos que ya existían un horario de lunes a viernes a su
hora de siempre, vigente desde su creación. Sin tabla de historial: los cambios
de nombre, horario y titular van a `auditoria`, que es inmutable (RNF-04), y el
detalle del grupo los lee de ahí (HU38-E5).

**«Hoy» es la fecha de Colombia**, calculada en la aplicación
(`src/common/fecha-local.ts`) y pasada a SQL: la conexión está en UTC y
`CURDATE()` diría que ya es mañana desde las 7 de la noche.

## v5 — HU23 (cambio puntual de la hora de salida)

Script: `db/migrations/005_hu23_cambio_hora.sql`

**`cambio_hora_salida`**: una excepción fechada sobre el horario semanal. La
hora de salida de una fecha es la del cambio vigente de esa fecha si lo hay; si
no, la de `grupo_horario` (RN-S54). Pasados esos días la salida vuelve sola a la
hora habitual: nada se deshace.

- **Una fila por fecha**; las registradas juntas comparten `cambio_uuid`, para
  que HU26 pueda revertir un día o el cambio completo.
- `hora_anterior` guarda la hora que regía ese día al registrar el cambio.
- **Un solo cambio vigente por grupo y fecha**, sostenido en la base con la
  columna generada `vigente_unico` y `uq_cambio_vigente` (el mismo recurso que
  `titular_unico`). Un segundo cambio para la misma fecha deja el anterior en
  `REEMPLAZADO`: nada se borra (RN-S16).
- `REVERTIDO` queda para HU26.

El aviso a las familias (HU23-E1) queda en `auditoria` como `AVISO_NOTIFICADO`.
La bandeja de avisos dentro de la aplicación (`aviso`, `aviso_destinatario`)
espera a que D-11 decida el canal.

## Pase, autorización a terceros y entrega — HU04, HU05, HU06

Scripts: `006_hu04_pase.sql`, `007_hu05_autorizacion_tercero.sql`,
`008_hu06_entrega.sql`

**`pase_qr`**: un pase por jornada y de un solo uso. «Vencido» no se guarda: sale
de la hora de salida efectiva más el margen, así un cambio de hora ajusta los
pases ya emitidos (HU23-E3). El código del QR tampoco se guarda: es el `uuid` con
una firma del servidor, sin datos del menor (RNF-02).

**`autorizacion_tercero`**: los datos del tercero van en la autorización, no en
una tabla `tercero` aparte como se había previsto: son la constancia de lo que el
titular declaró ese día.

**`entrega`**: bitácora inmutable con triggers (RNF-04). Una por estudiante y
jornada, y una por pase. El comentario de `validacion_manual` en la migración 008
cita HU06-E7; el escenario es HU06-E8 (ingreso manual). La migración ya está
aplicada y no se edita.

## Correo opcional del tercero — HU05, HU23-E3

Script: `009_hu05_correo_tercero.sql`

`autorizacion_tercero.correo`, opcional. El tercero no tiene cuenta: ese correo es
la única forma de avisarle que cambió la hora de salida del día autorizado. Si está
en `NULL`, se le pide al titular que le informe.

## Pendiente en las próximas HU

- **EP02/HU11**: `restriccion_custodia`, `soporte_legal`, `incidente_seguridad`.
- **EP03**: `excepcion_retiro`. **EP04**: `excusa_medica`.
