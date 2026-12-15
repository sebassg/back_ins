# AGENTS.md

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for these, so check them before adding another library or writing your own:

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). GraphQL: [`@nestjs/graphql`](https://docs.nestjs.com/graphql/quick-start.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md). Microservices: [`@nestjs/microservices`](https://docs.nestjs.com/microservices/basics.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Idempotency keys: [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency.md). Transactional outbox: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox.md). Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Running a scheduled job on one instance, and locks: [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks.md). Processes that take days: [`@nestjs/workflows`](https://docs.nestjs.com/reliability/workflows.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

Validation works with Zod, Valibot, ArkType or any other Standard Schema library, with no classes or decorator metadata: `StandardSchemaValidationPipe` with `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). `class-validator` still works, through `ValidationPipe`.

`NodeAdapter` from `@nestjs/platform-node` is the fastest HTTP adapter, ahead of Fastify (https://docs.nestjs.com/http/performance.md). Note that this project does **not** use it: only `@nestjs/platform-express` is installed, and `NestFactory.create(AppModule)` takes the default Express adapter. Switching adapters is a decision, not a cleanup.

A route handler can return a web `Response`, a `ReadableStream` or an async generator, and Nest streams it as it's produced (https://docs.nestjs.com/http/streaming-responses.md).

Nest's packages are ESM only, and this project is ESM too: relative imports end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app, applies `helmet()`, sets the global prefix `api/v1` (so every route lives under `/api/v1/...` — an e2e test or a `curl` without it gets a 404) and listens on `PORT` (3000 by default). `src/app.module.ts` is the root module that imports the others; it also registers `ThrottlerGuard` as an `APP_GUARD` (100 req/min under the `general` throttler) and `StandardSchemaValidationPipe` as an `APP_PIPE`. `AuthenticationModule` and `AuthorizationModule` are registered inside `src/modules/auth/auth.module.ts`, not at the root, and they install global guards: every route needs `@Public()`, `@Can()` or `@Can.Anyone()`, or it is denied. Unit tests sit beside the code as `*.spec.ts` and the e2e specs are in `test/` (`app`, `auth`, `estudiantes`, `limite-peticiones`); Vitest runs them (`npm test`, `npm run test:e2e`).

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Este proyecto

API del sistema de retiro seguro de estudiantes de la I.E. Esteban Ochoa
(Equipo 1.1). El backlog vive en `../docs/backlog/` (repositorio vecino, no este):
define **34 historias** (HU01–HU34, identificador plano, divididas por operación)
en un solo Product Backlog — 40 archivos `HU*.md`/`EP*.md`, que son 6 épicas
índice sin escenarios propios más esas 34 historias, con **151** escenarios.

El **Sprint 1 ya está entregado** (23 pts): HU12 (acceso del acudiente), HU27
(acceso del personal por rol), HU33 (activación de la cuenta y ciclo de la
sesión) y las tres historias de EP01 — HU01 registrar estudiante, HU02
consultarlos, HU03 actualizar la ficha; de EP01 hay API probada pero ninguna
pantalla. El **Sprint 2 está en curso** (35 pts, fijado por el Product Backlog
del 2026-12-12): HU05, HU28, HU29, HU06, HU32, HU36, HU04, HU23, HU37 y HU38. De
él ya están HU28 (crear la cuenta del personal, con su usuario institucional),
HU29 (listado con búsqueda, filtros y último ingreso, y ficha), la API de los grupos con horario
semanal y docente titular (HU36, HU37, HU38 y HU32, módulo `grupos`), el
cambio puntual de la hora de salida (HU23, en el mismo módulo), el pase QR y la
autorización a un tercero (HU04 y HU05, módulo `pases`) y la validación y entrega
en la portería (HU06, módulo `entregas`). El plan
está en `../docs/backlog/plan-de-sprints.md` y el mapa historia↔código en
`../docs/backlog/trazabilidad.md`: consúltelos antes de dar por pendiente o por
hecha una historia.

- **Arquitectura en capas sobre un monolito modular, no MVC** (el backend no
  tiene vista: es una API REST). Por petición: `Controller` (HTTP, DTOs, códigos)
  → `Service` (las reglas) → `Repository` (**SQL crudo**). Una capa solo llama a la
  de abajo; el controlador no lleva reglas y el servicio no escribe SQL ni sabe de
  HTTP. Los módulos se organizan por área del dominio, no por capa técnica: no
  hay una carpeta `controllers/` global. El detalle y el mapa de módulos por
  historia están en `docs/arquitectura.md`.
- **La capa de repositorio es SQL crudo, no un ORM.** Los cuatro repositorios
  (`auditoria`, `auth/credenciales`, `usuarios`, `estudiantes`) y los dos stores
  de `src/modules/auth/stores/` ejecutan SQL con `DataSource.query()`, con el
  `DataSource` inyectado por `@InjectDataSource()`. **No existe ninguna entidad
  en el proyecto**: no hay un solo `@Entity`, ni carpeta `entities/`, ni se usa
  `Repository<T>` de TypeORM. De `@nestjs/typeorm` solo se aprovecha la conexión.
  Los ayudantes para el SQL (`fecha`, `filasAfectadas`, `json`) están en
  `src/common/sql.ts`. Si agrega una consulta, siga ese patrón; no introduzca
  entidades sin que una decisión lo justifique.
  Ojo con una pista engañosa: `src/database/database.module.ts:27` activa
  `autoLoadEntities: true` sin que haya una sola entidad que cargar. Es inocuo
  (no crea ni altera nada), pero **no lo lea como señal de que hay entidades**.
- **El esquema de la base de datos vive en `db/migrations/*.sql`, y es la única
  fuente de verdad.** En `database.module.ts`, `synchronize` y `migrationsRun`
  están en `false`: la aplicación nunca crea ni altera una tabla. Un cambio de
  esquema es un script nuevo (forward-only, numerado), más una actualización de
  `db/diagrama/er.mmd` y de `db/diagrama/CHANGELOG.md`. El diseño y su porqué
  están en `db/README.md`: léalo antes de tocar las tablas de usuarios o de
  sesión.
- **Trece tablas, separadas por responsabilidad.** Las siete de
  `001_hu07_hu12_autenticacion.sql` (HU12, HU27 y HU33): `usuario` (quién es la
  persona), `credencial` (1:1, lo que cambia al entrar: hash, intentos fallidos,
  bloqueo), `sesion` (una por inicio de sesión, es la *familia* de refresh tokens
  y es lo que se revoca), `refresh_token` (los tokens que rotan dentro de una
  sesión), `token_correo` (los enlaces enviados al correo registrado: activación
  —HU33— y recuperación —HU12—), `intento_login` (bitácora de intentos, alimenta
  la regla de los cinco fallos) y `auditoria` (bitácora institucional inmutable,
  RNF-04). Las cuatro que añadió `002_hu01_estudiantes.sql` (EP01): `grupo` (el
  curso de preescolar y su hora de salida, que es del grupo y no del estudiante),
  `estudiante` (quién es el menor; no cuelga de `usuario` porque un niño de
  preescolar no inicia sesión), `acudiente_estudiante` (quién responde por él y
  con qué parentesco; es tabla y no una columna porque la relación es N:M) y
  `autorizacion_tratamiento_datos` (el consentimiento de la Ley 1581 de 2012).
  Y la de `004_hu36_grupos_horario.sql` (HU36–HU38): `grupo_horario`, el
  horario semanal **versionado** de cada grupo (una hora por día de clase, con
  `vigente_desde`/`vigente_hasta`); `grupo.hora_salida` quedó como hora de
  referencia, y la hora de un día concreto se lee de `grupo_horario`.
  Y la de `005_hu23_cambio_hora.sql` (HU23): `cambio_hora_salida`, una fila
  por fecha con la hora puntual que prevalece ese día sobre el horario semanal.
  **La hora de salida de una fecha se pide a `HoraSalidaService`** (módulo
  `grupos`), nunca a una tabla: combina el horario semanal vigente y el
  cambio puntual (RN-S54).
  Las de HU04, HU05 y HU06 son `006`, `007` y `008`: `pase_qr`,
  `autorizacion_tercero` y `entrega`, esta última inmutable por triggers. **Un
  pase o una autorización «vencidos» no son un estado guardado**: los calcula
  `PasesService` con la hora de salida efectiva y `PASE_MARGEN_MINUTOS`. El
  código del QR tampoco se guarda. La hora se pide a `Reloj`, no a `new Date()`.
  Las restricciones de custodia se consultan por `RestriccionesPort`, que hasta
  HU07 responde «ninguna».
  No mueva columnas de acceso a `usuario` ni agregue banderas deducibles del
  estado (no existe un `debe_cambiar_contrasena` a propósito).
- **El rol es un dato técnico quemado**: ENUM `usuario.rol` con `ACUDIENTE`,
  `DOCENTE` y `ADMINISTRATIVO`. Los permisos se expresan en código, con las
  políticas de `@nestjs/authorization`, no en tablas. No introduzca `permiso` ni
  `rol_permiso` sin que una historia lo pida; el camino está escrito en
  `db/diagrama/CHANGELOG.md`.
- **Los catálogos fijos son ENUM, no tablas** (tipo de documento, rol, motivos).
- **Dominio en español, técnica en inglés.** Tablas, columnas, entidades y
  nombres del negocio en español (`usuario`, `credencial`, `intento_login`),
  igual que el backlog; los nombres propios del framework, como siempre.
- **Autenticación y autorización con los paquetes de Nest**:
  `@nestjs/authentication` (refresh tokens con rotación y detección de reuso,
  enlaces de correo; contraseñas con scrypt vía `PasswordHasher` —esa es la clase
  real, la que se inyecta en `auth.service.ts`; no existe un `CredentialsService`) y
  `@nestjs/authorization` (políticas con `@Can()`). `sesion` + `refresh_token`
  implementan el contrato `RefreshTokenStore` (la `sesion` es la *familia*) y
  `token_correo` el contrato `EmailTokenStore`: al implementar esos stores,
  respete sus reglas de escritura condicional y atomicidad, documentadas en los
  propios typings. **No hay sesión por cookie**, pero `auth.module.ts` sí registra
  un `InMemorySessionStore`: `PasswordResetService` cierra también las sesiones de
  cookie al restablecer la contraseña y por eso exige un store `sessions`, así que
  se le entrega uno en memoria que siempre está vacío para que producción no lo
  rechace. Es una dependencia que se satisface, no un lugar donde el proyecto
  guarde sesiones: la sesión real vive en la tabla `sesion`. El propio módulo lo
  explica en sus comentarios; no lo quite creyendo que sobra.
- **Reglas del backlog que el código debe sostener** (los identificadores son los
  del backlog, `../docs/backlog/HU*.md`): mensaje de error genérico ante
  credenciales incorrectas (HU12-E2) y bloqueo de 15 minutos al quinto intento
  fallido (HU12-E3); enlace de recuperación válido por 30 minutos y de un solo uso
  (HU12-E6 al emitirlo, HU12-E7 al restablecer con él, HU12-E8 al rechazarlo
  vencido o ya usado); desactivar a un funcionario es HU31-E1, y que al hacerlo
  se cierren sus sesiones abiertas es el efecto que exige HU27-E3; los guards
  niegan por omisión (HU27-E2); `auditoria` e `intento_login` son inmutables
  (RNF-04); nunca se registran contraseñas, tokens ni datos sensibles de un menor
  en bitácoras o logs (Ley 1581 de 2012, RNF-03).
  Cuidado al leer código o documentos viejos: la numeración del V1 daba tres
  escenarios por historia y la conciliación la reemplazó, así que `HU12-E3`
  significaba *recuperación* y hoy es *bloqueo al quinto fallo*. Verifique
  cualquier cita contra `grep '^### HU' ../docs/backlog/HU*.md` antes de copiarla.
- `npm install` usa `--legacy-peer-deps` por un fallo de npm 10.9 al resolver el
  grafo de pares de Vitest.
