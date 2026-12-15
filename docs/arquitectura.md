# Arquitectura del backend

> Documento de referencia del equipo y base para la sección de arquitectura del
> informe. Acompaña a `db/README.md`, que explica el modelo de datos.

## No es MVC

Conviene decirlo con precisión, porque el nombre se presta a confusión: **esto no
es MVC**. El patrón MVC necesita una **Vista** que el servidor renderiza; aquí el
backend es una API REST que devuelve JSON y la vista vive en el cliente (la app
del acudiente y el panel web institucional). NestJS *puede* trabajar con
plantillas y hacer MVC, pero no es lo que estamos construyendo: que llame
`controller` y `service` a sus piezas es herencia de Angular, no una indicación
de MVC.

Lo que implementamos es una **arquitectura en capas sobre un monolito modular**,
con inyección de dependencias.

## Vista del sistema: tres niveles

```
┌────────────────────────┐   HTTPS/JSON   ┌────────────────────────┐   SQL   ┌──────────┐
│  Cliente               │ ──────────────▶│  API REST (NestJS)     │ ───────▶│ MariaDB  │
│  app móvil · panel web │                │  reglas del negocio    │         │  datos   │
│  vista y estado de UI  │◀────────────── │  autenticación y roles │◀─────── │          │
└────────────────────────┘                └────────────────────────┘         └──────────┘
```

El backend no tiene vista. El cliente no habla con la base de datos. Toda regla
que proteja a un menor —quién puede retirarlo, con qué pase, en qué horario— vive
en la API, nunca en el cliente, porque un cliente se puede modificar.

## Vista interna: capas

Cada petición atraviesa las mismas tres capas, siempre en el mismo sentido:

```
Controller  ── HTTP: recibe el DTO, lo valida, traduce el resultado a códigos de estado.
   │           No contiene reglas de negocio.
   ▼
Service     ── Las reglas: el mensaje genérico de HU12-E2, los 5 intentos y los
   │           15 minutos de bloqueo de HU12-E3, el enlace de recuperación de
   │           30 minutos y un solo uso (HU12-E6, HU12-E7 y HU12-E8),
   │           qué se audita.
   │           No sabe de HTTP ni escribe SQL.
   ▼
Repository  ── Acceso a datos con TypeORM sobre las tablas de db/.
               No contiene reglas de negocio.
```

Una capa solo llama a la de abajo. Si un servicio necesita a otro servicio, se
inyecta; si dos módulos se necesitan entre sí, es señal de que falta mover algo.

**Por qué repositorio propio y no TypeORM en el servicio**: porque así las reglas
se pueden probar sin base de datos. El test de "al quinto intento se bloquea 15
minutos" no debería necesitar un contenedor de MariaDB corriendo.

## Estructura de un módulo

```
src/modules/auth/
├── auth.module.ts
├── auth.controller.ts             HTTP: DTOs, códigos, cabeceras
├── auth.service.ts                reglas: 5 intentos, 15 min, 30 min
├── correos.service.ts             los correos de activación y recuperación
├── jwt.provider.ts                lee el usuario del access token, sin consultar la base
├── credenciales.repository.ts     escrituras sobre `credencial` sin carreras
├── dto/                           forma de la petición y de la respuesta
├── handlers/                      los enlaces de correo: activación y recuperación
├── policies/                      quién puede qué (HU27-E2)
└── stores/                        adaptadores de @nestjs/authentication
```

El módulo de EP01 sigue la misma forma, sin `handlers/`, `policies/` ni
`stores/`:

```
src/modules/estudiantes/
├── estudiantes.module.ts
├── estudiantes.controller.ts   HTTP: DTOs, 201, 409 con el campo en conflicto
├── estudiantes.service.ts      reglas: duplicidad, reutilizar al acudiente, activación
├── estudiantes.repository.ts   la transacción de HU01-E1 y las consultas
├── estudiante.types.ts         los ENUM del dominio y la forma de la ficha
└── dto/                        esquemas zod de la petición
```

Los grupos tienen su propio módulo desde HU36; el de estudiantes solo
comprueba que el grupo elegido exista:

```
src/modules/grupos/
├── grupos.module.ts
├── grupos.controller.ts   HTTP: crear, listar, detalle, nombre, horario, titular y cambios de hora
├── grupos.service.ts      reglas: nombre único, horario completo, titular docente activa,
│                          el horario nuevo rige desde mañana, la docente solo ve sus grupos
├── grupos.repository.ts   `grupo` y `grupo_horario` (versionado), y el historial leído de `auditoria`
├── cambios-hora.service.ts     HU23: días desde hoy, misma hora, titular o administrativo; aviso por correo
├── cambios-hora.repository.ts  `cambio_hora_salida` y a quién avisar
├── hora-salida.service.ts      la hora de salida efectiva de un grupo en una fecha (RN-S54)
├── horario.ts             funciones puras: normalizar el nombre, resumir el horario
├── grupo.types.ts
└── dto/
```

El pase y la portería son dos módulos, porque los usan roles distintos:
`src/modules/pases/` (el acudiente: HU04 y HU05) y `src/modules/entregas/` (la
docente: HU06). `entregas` lee los pases por `PasesRepository` y decide la
vigencia con `PasesService`, para que el acudiente y la portería nunca vean horas
distintas. `src/modules/restricciones/` es por ahora un puerto que responde «sin
restricciones»: HU07 solo tendrá que cambiar el proveedor. La hora sale siempre de
`common/reloj.ts`, que las pruebas fijan.

La cuenta del acudiente la escribe `UsuariosRepository.insertarAcudienteEn()`,
que recibe el `EntityManager` de la transacción: así el SQL de `usuario` se queda
en el módulo que es su dueño, y la transacción vive en un solo lugar.

### Las carpetas transversales

```
src/
├── config/      validación del .env con zod; la app no arranca si falta algo
├── database/    conexión a MariaDB (synchronize: false)
├── common/      dos ayudantes: `sql.ts` (filas afectadas y fechas del driver de
│               MariaDB) y `contexto-peticion.ts` (el dispositivo y el motivo de
│               revocación que los stores necesitan y sus contratos no llevan)
├── salud/       endpoint de estado
└── modules/     un módulo por área del dominio
```

### Dos matices que impone el entorno

- **`stores/` son puertos y adaptadores.** `RefreshTokenStore` y `EmailTokenStore`
  son interfaces que define `@nestjs/authentication`; nosotros escribimos su
  implementación contra MariaDB. Es arquitectura hexagonal en pequeño, impuesta
  por el framework, y conviene respetar sus reglas de escritura condicional y
  atomicidad (están documentadas en los typings del paquete).
- **`policies/` no son tablas.** El control de acceso de HU27-E2 se expresa en
  código, con las políticas de `@nestjs/authorization`, sobre el ENUM
  `usuario.rol`. Ver `db/README.md` para el porqué de no tener tablas de permisos.

## Mapa de módulos y su relación con el backlog

| Módulo | Historias | Qué contiene |
|---|---|---|
| `auth` | HU12, HU27 | Inicio de sesión, renovación, cierre, activación y recuperación. Políticas por rol |
| `usuarios` | EP01, HU27, HU28, HU29 | Provisión de cuentas (acudientes con EP01, personal con HU28), listado y ficha del personal (HU29) y desactivación |
| `estudiantes` | EP01 | Estudiantes y su vínculo con acudientes |
| `grupos` | HU36, HU37, HU38, HU32, HU23 | Grupos con su horario semanal versionado, su docente titular y sus cambios puntuales de hora; `HoraSalidaService` da la hora de salida efectiva de un día, que leen HU04–HU06 |
| `pases` | HU04, HU05 | Código QR del titular y autorizaciones temporales a terceros |
| `entregas` | HU06 | Validación en portería y registro inmutable de la entrega |
| `restricciones` | EP02, HU11 | Restricciones de custodia con soporte legal e incidentes |
| `excepciones` | EP03 | Autorizaciones de emergencia aprobadas por el personal administrativo (coordinación) |
| `excusas` | EP04 | Excusas médicas y retiro anticipado |
| `jornada` | EP05 | Cambios en la hora de salida y su notificación |
| `auditoria` | HU22, RNF-04 | Escritura de la bitácora y los reportes del personal administrativo (rectoría) |

Los módulos se organizan **por área del dominio, no por capa técnica**: no existe
una carpeta `controllers/` con todos los controladores. La regla para ubicar un
archivo nuevo es "¿de qué habla?", no "¿qué tipo de clase es?".

## Decisiones y lo que se descartó

| Decisión | Por qué |
|---|---|
| Capas por módulo | Es el Nest idiomático: lo que el equipo va a encontrar en cualquier ejemplo o documentación |
| Monolito modular, no microservicios | Un colegio, un despliegue, cinco desarrolladores aprendiendo el framework. Los módulos ya marcan las fronteras si algún día hiciera falta separar |
| Hexagonal completa, descartada | Dominio puro, casos de uso y puertos son cuatro carpetas y tres archivos por operación: para 12 historias y este equipo, la ceremonia cuesta más de lo que aporta. Donde sí aplica (los stores) está, porque el framework lo impone |
| TypeORM solo como mapeador | El esquema es de los scripts de `db/`; TypeORM corre con `synchronize: false` |
