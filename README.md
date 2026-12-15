# Retiro Seguro — API

Backend del sistema de **retiro seguro de estudiantes de preescolar** de la
I.E. Esteban Ochoa (Equipo 1.1). Reemplaza la verificación informal en la
portería por una validación digital auditada: credenciales por rol, pase QR,
autorizaciones a terceros, restricciones de custodia y bitácora.

**Stack**: Node.js + TypeScript · NestJS 12 (ESM) · MariaDB 11 · TypeORM · Vitest.

## Estado

| Entrega | Historias | Estado |
|---|---|---|
| v1 | HU12 (inicio de sesión del acudiente) · HU27 (inicio de sesión del personal por rol) · HU33 (activación de la cuenta y ciclo de la sesión) | Endpoints implementados, con pruebas unitarias y e2e —la desactivación de cuentas (`usuarios.service`) solo está cubierta por las de extremo a extremo— |
| v2 | EP01 (registro de estudiantes y provisión de la cuenta del acudiente titular) | Endpoints implementados, con pruebas unitarias y e2e |
| v3 | HU28 (crear la cuenta de un docente o administrativo) · HU29 (listado con búsqueda, filtros por rol y estado y último ingreso, y ficha) | Endpoints implementados, con pruebas unitarias y e2e |
| v4 | HU36–HU38, HU32 y HU23 (grupos, titular y hora de salida) · HU04 (pase QR) · HU05 (autorización a un tercero) · HU06 (validación y entrega) | Endpoints implementados, con pruebas unitarias y e2e |

El diseño de la base de datos, el modelo de sesión y el de roles están en
**[`db/README.md`](db/README.md)**; el diagrama ER, en
[`db/diagrama/er.mmd`](db/diagrama/er.mmd). La arquitectura del backend —capas,
módulos y por qué no es MVC— está en **[`docs/arquitectura.md`](docs/arquitectura.md)**.

## Puesta en marcha

```bash
npm install --legacy-peer-deps   # ver nota al final
cp .env.example .env             # genere JWT_SECRET y ajuste las credenciales
npm run db:up                    # MariaDB en Docker
npm run db:install               # aplica db/migrations/* y db/seeds/*
npm run start:dev                # API en http://localhost:3000/api/v1
```

Comprobación rápida: `curl http://localhost:3000/api/v1/salud`

Los correos de activación y recuperación llegan a Mailpit:
<http://localhost:8025>.

### Primer ingreso (cuenta administrativa de la semilla)

La semilla crea la cuenta de secretaría sin contraseña. Para activarla:

```bash
curl -X POST localhost:3000/api/v1/auth/reenviar-activacion \
  -H 'Content-Type: application/json' -d '{"numeroDocumento":"1000000001"}'
# Abra el correo en Mailpit, copie el token del enlace y:
curl -X POST localhost:3000/api/v1/auth/activar \
  -H 'Content-Type: application/json' -d '{"token":"<token>","contrasena":"<su contraseña>"}'
```

## Endpoints (v1)

Todas las rutas están bajo `/api/v1`. Las de `auth/` y `salud` son públicas; el
resto exige `Authorization: Bearer <accessToken>`.

| Método y ruta | Historia | Qué hace |
|---|---|---|
| `GET salud` | — | Estado del servicio y de la conexión a la base de datos |
| `POST auth/iniciar-sesion` | HU12-E1, HU27-E1, HU28-E2 | Documento o usuario institucional, y contraseña → `accessToken` (15 min), `refreshToken` (30 d) y el rol |
| `POST auth/renovar` | HU33-E4, HU33-E5 | Rota el refresh token; reusar uno ya usado cierra la sesión entera |
| `POST auth/cerrar-sesion` | HU33-E6 | Cierra la sesión del dispositivo |
| `POST auth/recuperar-contrasena` | HU12-E6 | Envía el enlace (30 min, un uso) al correo registrado; misma respuesta exista o no el documento |
| `POST auth/restablecer-contrasena` | HU12-E7 · HU12-E8 si el enlace venció o ya se usó | Token del enlace + contraseña nueva; cierra todas las sesiones |
| `POST auth/reenviar-activacion` | HU33-E2 | Reenvía el enlace de activación (72 h) a una cuenta pendiente |
| `POST auth/activar` | HU33-E1 | Token del enlace + la contraseña que la persona elige |
| `GET usuarios/yo` | HU27-E6, HU27-E1 | Perfil y rol, para armar el menú |
| `POST usuarios` | HU28-E1, HU28-E2, HU28-E3 | Solo `ADMINISTRATIVO`. Crea la cuenta de un docente o administrativo sin contraseña y le envía el enlace de activación; 409 con `campo` si el documento, el correo o el usuario institucional ya están en uso |
| `GET usuarios?rol=&estado=&buscar=` | HU29-E1, HU29-E3 | Solo `ADMINISTRATIVO`. Las cuentas del personal con su último ingreso, paginadas; los filtros se combinan con la búsqueda. Nunca datos de credencial |
| `GET usuarios/:uuid` | HU29-E2 | Solo `ADMINISTRATIVO`. Ficha de una cuenta del personal: quién la creó, cuándo, si ya está activada y su último ingreso |
| `PATCH usuarios/:uuid/desactivar` | HU31-E1, HU27-E2, HU27-E3 | Solo `ADMINISTRATIVO`; cierra todas las sesiones del usuario |
| `POST estudiantes` | HU01-E1, HU01-E7 | Registra al menor, lo vincula con su acudiente titular, abre la cuenta de ese acudiente y le envía el enlace de activación |
| `GET estudiantes?buscar=` | HU02-E1 | Busca por nombre o documento, paginado |
| `GET estudiantes/:uuid` | HU02-E2 | Ficha con grupo, acudientes, autorización de datos y quién hizo el último cambio |
| `PATCH estudiantes/:uuid` | HU03-E1 | Cambia la ficha del estudiante |
| `PATCH estudiantes/:uuid/acudientes/:uuidAcudiente` | HU03-E2 | Datos de contacto del acudiente y estado de su vínculo |
| `GET grupos` | HU01-E1 | Los grupos de preescolar, para elegir el del estudiante |
| `GET pases/mios` | HU04-E1, E2, E3, E5 | Pase de hoy de cada estudiante a cargo; el código solo si está vigente |
| `GET autorizaciones/ventana` | HU05-E2 | Días que se pueden elegir, con su hora de salida (`?estudianteUuid=`) |
| `POST autorizaciones` | HU05-E1 · HU05-E5 | Autoriza a un tercero un día; el rechazo trae `campo` y `codigo` |
| `GET autorizaciones/mias` | HU05-E7 | Las que otorgó el titular, con su estado |
| `GET autorizaciones/:uuid/pase` | HU05-E4 | El pase temporal, para mostrar o compartir |
| `DELETE autorizaciones/:uuid` | HU05-E7 | Cancela, revoca el pase y avisa a la docente |
| `GET entregas/grupo/:id` | HU06-E1 | Lista de salida del grupo, avance y novedades; solo su titular |
| `POST entregas/validar` | HU06-E2 a E6, E8 | Veredicto por `codigo` o por `documento`; no registra la entrega |
| `POST entregas` | HU06-E2 · HU06-E3 | Vuelve a validar, registra la entrega e invalida el pase |

Un fallo de inicio de sesión responde siempre 401 `Usuario o contraseña
incorrectos` (HU12-E2); al quinto fallo la cuenta se bloquea 15 minutos
(HU12-E3). Cinco rutas de `auth/` tienen un límite de 10 peticiones por minuto
—`iniciar-sesion`, `recuperar-contrasena`, `restablecer-contrasena`,
`reenviar-activacion` y `activar`—; `renovar` y `cerrar-sesion` se quedan en el
límite general de 100 por minuto.

Las rutas de `estudiantes/` son solo para `ADMINISTRATIVO`. HU01-E2 pide
«señalar el campo concreto» que falta o está en conflicto, así que un documento
ya registrado responde 409 con el campo señalado (HU01-E3)
—`{ "message": "...", "campo": "acudiente.correo" }`— y los campos faltantes,
400 con el detalle por campo.

El acudiente que se registra con un estudiante **no recibe contraseña**: le llega
un enlace de activación (72 h) y él define la suya, igual que la cuenta de la
semilla. Si ese acudiente ya tenía cuenta porque otro hijo estaba registrado, se
reutiliza y no se le envía nada (HU01-E5).

`npm run test:e2e` necesita la base de datos arriba (`npm run db:up && npm run db:install`).

## Comandos

| Comando | Para qué |
|---|---|
| `npm run start:dev` | API con recarga en caliente |
| `npm run build` | Compila a `dist/` |
| `npm test` / `npm run test:e2e` | Pruebas unitarias / de extremo a extremo |
| `npm run lint` / `npm run format` | Análisis estático / formato |
| `npm run db:up` / `db:down` | Levanta / detiene MariaDB y Mailpit en Docker |
| `npm run db:install` | Aplica migraciones y semillas (idempotente) |
| `npm run db:reset` | **Borra** el volumen y reconstruye la BD desde cero |

## Estructura

```
db/                  esquema SQL, semillas y diagrama ER (fuente de verdad)
src/
├── config/          validación del .env con zod (falla al arrancar si algo falta)
├── database/        conexión a MariaDB (synchronize: false)
├── salud/           endpoint de estado
├── common/          filtro del 403, pipe de identificadores, contexto de la petición y ayudantes de SQL
└── modules/         un módulo por área del dominio (auth, usuarios, ...)
test/                pruebas de extremo a extremo
```

## Notas

- El esquema **solo** cambia agregando un script en `db/migrations/`. TypeORM no
  crea ni altera tablas.
- `.env` no se versiona. `JWT_SECRET` debe tener 32 caracteres o más:
  `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
- La instalación usa `--legacy-peer-deps` por un fallo de resolución de pares de
  npm 10.9 con el grafo de Vitest (`Cannot read properties of null (reading
  'edgesOut')`). Con el `package-lock.json` versionado, `npm install` ya funciona
  sin la bandera.
