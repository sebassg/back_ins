-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 001 · HU07 (acceso del acudiente: ingreso y recuperación)
--                 HU12 (acceso del personal institucional por rol)
--                 HU14 (activación de la cuenta y ciclo de la sesión)
--
--  El nombre del archivo solo nombra HU07 y HU12, pero esta migración también
--  crea las tablas de HU14: `token_correo` sostiene la activación, y `sesion`
--  con `refresh_token` sostienen el ciclo de la sesión. El nombre no se corrige
--  porque el script es forward-only y ya está aplicado: renombrarlo rompería el
--  historial.
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita; los cambios
--  posteriores van en 002_, 003_, etc.
--
--  Siete tablas, divididas por responsabilidad:
--    usuario        → quién es la persona
--    credencial     → cómo entra y qué le pasa cuando falla al entrar
--    sesion         → cada inicio de sesión, revocable (HU14)
--    refresh_token  → los tokens que rotan dentro de una sesión (HU14)
--    token_correo   → enlaces de activación (HU14) y de recuperación (HU07)
--    intento_login  → bitácora de intentos (HU07-E2)
--    auditoria      → bitácora institucional inmutable (RNF-04)
--
--  Convenciones:
--   · Motor InnoDB, utf8mb4. Fechas DATETIME(3) y SIEMPRE en UTC.
--   · Tokens, hashes, correos y documentos en collation binaria: su
--     comparación debe ser exacta, sin equivalencias de acentos ni mayúsculas.
--   · La aplicación nunca borra un usuario ni una fila de bitácora: cambia el
--     estado (HU13.4-E4). El esquema, en cambio, no lo impide: `credencial`,
--     `sesion` y `token_correo` cascadean desde `usuario`, y `refresh_token`
--     lo hace en cadena a través de `sesion`, así que un DELETE manual se
--     llevaría esas cuatro tablas. Lo único que lo frena son `auditoria` e
--     `intento_login`, que están en ON DELETE RESTRICT: en cuanto el usuario
--     tiene una fila de bitácora, el DELETE falla. La política es de la
--     aplicación; la garantía del esquema llega solo hasta ahí.
--   · Los catálogos fijos (tipo de documento, rol) son ENUM, no tablas: son
--     datos técnicos del sistema, no información que la institución administre.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. usuario — SOLO información de la persona.
--
--    Nada de lo que cambia al iniciar sesión vive aquí: eso está en credencial.
--
--    Sobre el rol: se queman los tres roles del sistema como ENUM. Los cargos
--    administrativos (coordinación, rectoría, secretaría) comparten
--    funcionalidad y se diferencian en permisos, no en pantallas, así que se
--    agrupan en ADMINISTRATIVO. Si más adelante la institución necesita
--    administrar permisos por cargo, el camino es agregar las tablas
--    rol / permiso / rol_permiso en una migración posterior y migrar este
--    ENUM a una llave foránea; hoy serían tablas vacías de requisito.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS usuario (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid             CHAR(36)     NOT NULL COLLATE utf8mb4_bin
                   COMMENT 'Identificador público: claim sub del JWT y rutas de la API. Evita exponer el documento o un id secuencial',
  tipo_documento   ENUM('CC','TI','RC','CE','PA','PEP') NOT NULL DEFAULT 'CC',
  numero_documento VARCHAR(20)  NOT NULL COLLATE utf8mb4_bin
                   COMMENT 'Usuario de inicio de sesión (HU07-E1). Único en todo el sistema: debe identificar sin ambigüedad',
  nombres          VARCHAR(100) NOT NULL,
  apellidos        VARCHAR(100) NOT NULL,
  correo           VARCHAR(150) NULL COLLATE utf8mb4_bin
                   COMMENT 'Destino del enlace de activación (HU14-E1) y de recuperación (HU07-E6). La aplicación lo normaliza a minúsculas. Admite NULL, pero una cuenta sin correo no puede activarse nunca: usuarios.repository.ts exige correo IS NOT NULL para emitir el enlace',
  telefono         VARCHAR(20)  NULL COMMENT 'Reservado para el canal SMS',
  rol              ENUM('ACUDIENTE','DOCENTE','ADMINISTRATIVO') NOT NULL,
  estado           ENUM('PENDIENTE_ACTIVACION','ACTIVO','INACTIVO') NOT NULL
                   DEFAULT 'PENDIENTE_ACTIVACION'
                   COMMENT 'PENDIENTE_ACTIVACION: cuenta creada por la institución, sin contraseña (HU13.1-E1), a la espera del enlace de HU14-E1. INACTIVO: cuenta desactivada por HU13.4-E1; cerrar las sesiones abiertas es el efecto que exige HU12-E3. El bloqueo temporal por intentos fallidos NO es un estado: vive en credencial.bloqueado_hasta (HU07-E3)',
  creado_por       BIGINT UNSIGNED NULL COMMENT 'Quién provisionó la cuenta: HU01.1-E1 para el acudiente que nace con el registro del estudiante, HU13.1-E1 para el personal',
  creado_en        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actualizado_en   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_usuario_uuid (uuid),
  UNIQUE KEY uq_usuario_documento (numero_documento),
  UNIQUE KEY uq_usuario_correo (correo),
  KEY ix_usuario_por_rol_estado (rol, estado),
  KEY ix_usuario_creado_por (creado_por),
  CONSTRAINT fk_usuario_creado_por FOREIGN KEY (creado_por) REFERENCES usuario (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Personas con cuenta: acudientes y personal institucional (HU07, HU12).';

-- -----------------------------------------------------------------------------
-- 2. credencial — todo lo que cambia al entrar (o al fallar al entrar).
--    Relación 1:1 con usuario. Se crea junto con la cuenta, con la contraseña
--    en NULL hasta que la persona la define desde el enlace de activación.
--
--    No existe una columna "debe cambiar la contraseña": es deducible.
--    Una cuenta sin contraseña está en PENDIENTE_ACTIVACION, y como siempre
--    se activa por enlace, el usuario final nunca recibe una contraseña que
--    deba cambiar después.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS credencial (
  usuario_id        BIGINT UNSIGNED  NOT NULL,
  hash_contrasena   VARCHAR(255)     NULL COLLATE utf8mb4_bin
                    COMMENT 'scrypt de PasswordHasher ($scrypt$ln=17,r=8,p=1$...). NULL mientras la cuenta no se ha activado',
  intentos_fallidos TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Fallos consecutivos; HU07-E3 bloquea al quinto. Se reinicia al ingresar bien',
  bloqueado_hasta   DATETIME(3)      NULL COMMENT 'HU07-E3: bloqueo temporal de 15 minutos',
  ultimo_ingreso_en DATETIME(3)      NULL,
  actualizado_en    DATETIME(3)      NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (usuario_id),
  CONSTRAINT fk_credencial_usuario FOREIGN KEY (usuario_id) REFERENCES usuario (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Estado de acceso de cada usuario (HU07-E1 el ingreso, HU07-E3 el bloqueo al quinto fallo).';

-- -----------------------------------------------------------------------------
-- 3. sesion — una fila por inicio de sesión, no por petición.
--    Es la "familia" de refresh tokens que exige RefreshTokenStore: los tokens
--    rotan dentro de ella y la sesión es lo que se revoca.
--
--    Aquí aterriza el efecto que exige HU12-E3 cuando HU13.4-E1 desactiva la
--    cuenta de un funcionario: una sola sentencia cierra sus sesiones.
--      UPDATE sesion SET revocada_en = NOW(3), motivo_revocacion = 'USUARIO_DESACTIVADO'
--      WHERE usuario_id = ? AND revocada_en IS NULL;
--
--    Revocar la sesión y no los tokens es lo correcto: un refresh que llegue
--    un instante después nace apuntando a una sesión ya revocada, así que
--    tampoco sirve.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sesion (
  id                CHAR(36)     NOT NULL COLLATE utf8mb4_bin
                    COMMENT 'Identificador de la familia de refresh tokens, generado al iniciar sesión',
  usuario_id        BIGINT UNSIGNED NOT NULL,
  creado_en         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expira_en         DATETIME(3)  NOT NULL
                    COMMENT 'Techo absoluto de la sesión (90 días): rotar no lo extiende (HU14-E4)',
  ultimo_uso_en     DATETIME(3)  NULL COMMENT 'Última renovación, para la pantalla de dispositivos activos',
  revocada_en       DATETIME(3)  NULL,
  motivo_revocacion ENUM('CIERRE_SESION','USUARIO_DESACTIVADO','CAMBIO_CONTRASENA',
                         'REUSO_DETECTADO','ADMINISTRATIVA') NULL
                    COMMENT 'CIERRE_SESION: el propio usuario cierra (HU14-E6). USUARIO_DESACTIVADO: efecto de HU13.4-E1, exigido por HU12-E3. CAMBIO_CONTRASENA: restablecimiento (HU07-E7). REUSO_DETECTADO: refresh reutilizado (HU14-E5). ADMINISTRATIVA: revocación sin motivo específico',
  claims            JSON         NULL
                    COMMENT 'Claims fijados al iniciar sesión (amr, auth_time); los heredan todos los tokens de la sesión',
  ip                VARBINARY(16) NULL COMMENT 'INET6_ATON(ip)',
  user_agent        VARCHAR(255) NULL,
  dispositivo       VARCHAR(100) NULL,
  PRIMARY KEY (id),
  KEY ix_sesion_usuario_activa (usuario_id, revocada_en),
  KEY ix_sesion_expira (expira_en),
  CONSTRAINT fk_sesion_usuario FOREIGN KEY (usuario_id) REFERENCES usuario (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Sesiones abiertas; una por inicio de sesión (HU14-E4), revocables (HU12-E3 al desactivar la cuenta, HU14-E6 al cerrar sesión).';

-- -----------------------------------------------------------------------------
-- 4. refresh_token — los tokens que rotan dentro de una sesión.
--    Se guarda solo el SHA-256; el token en claro nunca toca la base de datos.
--    Cada token vale UNA vez: si reaparece uno ya usado, dos partes lo tienen
--    (la aplicación y quien lo copió) y se revoca la sesión completa.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS refresh_token (
  id        CHAR(64)    NOT NULL COLLATE utf8mb4_bin COMMENT 'SHA-256 del refresh token',
  sesion_id CHAR(36)    NOT NULL COLLATE utf8mb4_bin,
  creado_en DATETIME(3) NOT NULL,
  expira_en DATETIME(3) NOT NULL COMMENT 'Vencimiento de este token (30 días)',
  usado_en  DATETIME(3) NULL
            COMMENT 'Se marca con una escritura condicional (UPDATE ... WHERE usado_en IS NULL)',
  PRIMARY KEY (id),
  KEY ix_refresh_token_sesion (sesion_id),
  KEY ix_refresh_token_expira (expira_en),
  CONSTRAINT fk_refresh_token_sesion FOREIGN KEY (sesion_id) REFERENCES sesion (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Refresh tokens rotatorios de cada sesión (HU14-E4; el reúso de uno ya usado dispara HU14-E5).';

-- -----------------------------------------------------------------------------
-- 5. token_correo — enlaces enviados al correo registrado.
--    Un solo mecanismo para los dos flujos, porque son el mismo problema
--    (probar que alguien controla el correo y dejarlo fijar una contraseña):
--      · activación de la cuenta creada por la institución
--        (HU14-E1, y HU14-E2 el reenvío)                   → 72 horas
--      · recuperación de contraseña (HU07-E6)              → 30 minutos
--    La tabla sirve a las dos historias: la activación y su reenvío son HU14,
--    la recuperación es HU07.
--    El token se consume de forma atómica y la fila se borra; el rastro del
--    hecho queda en auditoria, no aquí.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS token_correo (
  id         CHAR(64)     NOT NULL COLLATE utf8mb4_bin COMMENT 'SHA-256 del token; el token solo existe en el correo',
  proposito  ENUM('password-reset','email-verification') NOT NULL
             COMMENT 'Valores exigidos por el contrato EmailTokenStore. email-verification: activación (HU14-E1, HU14-E2). password-reset: recuperación (HU07-E6, HU07-E7)',
  usuario_id BIGINT UNSIGNED NOT NULL,
  correo     VARCHAR(150) NOT NULL COLLATE utf8mb4_bin
             COMMENT 'Dirección a la que se envió y la única para la que sirve',
  huella     CHAR(64)     NULL COLLATE utf8mb4_bin
             COMMENT 'SHA-256 del hash de contraseña al emitir: cualquier cambio invalida los enlaces anteriores (HU07-E8)',
  creado_en  DATETIME(3)  NOT NULL,
  expira_en  DATETIME(3)  NOT NULL
             COMMENT '72 horas si es activación, 30 minutos si es recuperación. Vencido, el enlace ya no sirve (HU14-E3, HU07-E8)',
  PRIMARY KEY (id),
  KEY ix_token_correo_usuario (usuario_id, proposito),
  KEY ix_token_correo_expira (expira_en),
  CONSTRAINT fk_token_correo_usuario FOREIGN KEY (usuario_id) REFERENCES usuario (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Tokens de activación (HU14-E1, HU14-E2) y de recuperación (HU07-E6, HU07-E7, HU07-E8).';

-- -----------------------------------------------------------------------------
-- 6. intento_login — HU07-E2: cada intento queda registrado con su motivo
--    real, aunque la respuesta al usuario sea siempre el mismo mensaje
--    genérico. Alimenta la regla de los cinco intentos (HU07-E3) y permite
--    analizar ataques. usuario_id queda NULL si el documento no existe, para
--    no revelar qué documentos están registrados.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS intento_login (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id          BIGINT UNSIGNED NULL,
  documento_ingresado VARCHAR(20)     NOT NULL COLLATE utf8mb4_bin,
  exitoso             BOOLEAN         NOT NULL,
  motivo_fallo        ENUM('CREDENCIAL_INVALIDA','USUARIO_INEXISTENTE','CUENTA_BLOQUEADA',
                           'CUENTA_INACTIVA','CUENTA_SIN_ACTIVAR') NULL
                      COMMENT 'El motivo real, que el usuario no ve: CREDENCIAL_INVALIDA y USUARIO_INEXISTENTE son HU07-E2, CUENTA_BLOQUEADA es HU07-E3, CUENTA_SIN_ACTIVAR es HU07-E4 y CUENTA_INACTIVA es HU07-E5',
  ip                  VARBINARY(16)   NULL COMMENT 'INET6_ATON(ip)',
  user_agent          VARCHAR(255)    NULL,
  creado_en           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_intento_documento_fecha (documento_ingresado, creado_en),
  KEY ix_intento_usuario_fecha (usuario_id, creado_en),
  CONSTRAINT fk_intento_login_usuario FOREIGN KEY (usuario_id) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Bitácora de intentos de inicio de sesión (HU07-E2; insumo del bloqueo de HU07-E3).';

-- -----------------------------------------------------------------------------
-- 7. auditoria — bitácora institucional. RNF-04: no se puede modificar ni
--    borrar; los triggers de abajo lo impiden incluso para el DBA.
--
--    Hoy la tabla SOLO se escribe: trece puntos de `src/` insertan en ella y
--    no hay un solo SELECT sobre `auditoria` en todo el backend. Leerla
--    —consultar la bitácora filtrada, el historial de un estudiante y el
--    reporte del periodo— es HU10, que está pendiente. Hasta que exista, los
--    índices de abajo (por acción, por entidad y por usuario) están puestos
--    para esa consulta y nadie los usa todavía.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auditoria (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NULL COMMENT 'Quién ejecutó la acción; NULL si fue el sistema',
  rol        VARCHAR(30)     NULL
             COMMENT 'Rol con el que actuaba, congelado al momento del hecho. VARCHAR y no ENUM: un registro histórico no debe depender de los roles de hoy',
  accion     VARCHAR(60)     NOT NULL
             COMMENT 'Los trece valores que la aplicación emite hoy: LOGIN_EXITOSO, CUENTA_BLOQUEADA, REUSO_REFRESH_TOKEN, ACTIVACION_ENVIADA, CUENTA_ACTIVADA, RECUPERACION_SOLICITADA, CONTRASENA_RESTABLECIDA, USUARIO_CREADO, USUARIO_DESACTIVADO, ESTUDIANTE_REGISTRADO, ESTUDIANTE_ACTUALIZADO, ACUDIENTE_ACTUALIZADO, AUTORIZACION_DATOS_REGISTRADA. VARCHAR y no ENUM para que una historia nueva agregue su acción sin migrar la tabla',
  entidad    VARCHAR(40)     NULL COMMENT 'Tabla o agregado afectado',
  entidad_id VARCHAR(64)     NULL COMMENT 'Identificador del registro afectado (id o uuid)',
  detalle    JSON            NULL COMMENT 'Contexto del hecho. Nunca contraseñas, tokens ni datos sensibles del menor',
  ip         VARBINARY(16)   NULL,
  creado_en  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_auditoria_accion_fecha (accion, creado_en),
  KEY ix_auditoria_entidad (entidad, entidad_id),
  KEY ix_auditoria_usuario_fecha (usuario_id, creado_en),
  CONSTRAINT fk_auditoria_usuario FOREIGN KEY (usuario_id) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Bitácora inmutable de acciones (RNF-04, insumo de HU10).';

-- -----------------------------------------------------------------------------
-- Inmutabilidad de las bitácoras (RNF-04)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE TRIGGER trg_auditoria_no_update
BEFORE UPDATE ON auditoria FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de auditoria es inmutable, no admite UPDATE.';

CREATE OR REPLACE TRIGGER trg_auditoria_no_delete
BEFORE DELETE ON auditoria FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de auditoria es inmutable, no admite DELETE.';

CREATE OR REPLACE TRIGGER trg_intento_login_no_update
BEFORE UPDATE ON intento_login FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de intentos de login es inmutable, no admite UPDATE.';

CREATE OR REPLACE TRIGGER trg_intento_login_no_delete
BEFORE DELETE ON intento_login FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de intentos de login es inmutable, no admite DELETE.';
