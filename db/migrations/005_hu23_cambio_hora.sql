-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 005 · HU23 (cambio puntual de la hora de salida)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita; los cambios
--  posteriores van en 006_, 007_, etc.
--
--  Un cambio de hora es una EXCEPCIÓN FECHADA sobre el horario semanal
--  (RN-S54), no una edición de `grupo_horario`: pasados esos días, la salida
--  vuelve sola a la hora habitual y nada hay que deshacer.
--
--   · Una fila por FECHA. Las fechas que se registraron juntas comparten
--     `cambio_uuid`, para que HU26 pueda revertir un día o el cambio completo.
--   · `hora_anterior` guarda la hora que regía ese día al registrar el cambio:
--     el historial y el aviso la muestran, y revertir la recupera.
--   · Para una misma fecha solo hay un cambio VIGENTE. Si se registra otro, el
--     anterior pasa a REEMPLAZADO (no se borra: RN-S16). `vigente_unico` es la
--     columna generada que sostiene esa regla en la base, como
--     `titular_unico` en `acudiente_estudiante`.
--   · REVERTIDO lo usará HU26 (sin sprint definido); la tabla ya lo admite.
--   · El aviso a las familias (HU23-E1) queda en `auditoria` como
--     AVISO_NOTIFICADO con el número de destinatarios. La bandeja de avisos
--     dentro de la aplicación espera a D-11.
-- =============================================================================

CREATE TABLE IF NOT EXISTS cambio_hora_salida (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cambio_uuid    CHAR(36)        NOT NULL COMMENT 'Común a las fechas registradas juntas (HU26 revierte por fecha o por cambio)',
  grupo_id       BIGINT UNSIGNED NOT NULL,
  fecha          DATE            NOT NULL COMMENT 'El día afectado, en la hora local de la institución',
  hora_anterior  TIME            NOT NULL COMMENT 'La hora que regía ese día al registrar el cambio',
  hora_nueva     TIME            NOT NULL,
  motivo         ENUM('FESTIVIDAD','REUNION_DOCENTES','TERMINO_ANTICIPADO','JORNADA_PEDAGOGICA','OTRO') NOT NULL,
  detalle        VARCHAR(200)    NULL     COMMENT 'Obligatorio si el motivo es OTRO (10 a 200 caracteres, validado en la aplicación)',
  estado         ENUM('VIGENTE','REEMPLAZADO','REVERTIDO') NOT NULL DEFAULT 'VIGENTE',
  vigente_unico  TINYINT UNSIGNED AS (IF(estado = 'VIGENTE', 1, NULL)) PERSISTENT
                 COMMENT 'Solo existe para sostener uq_cambio_vigente: un cambio vigente por grupo y fecha',
  creado_por     BIGINT UNSIGNED NOT NULL,
  creado_en      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actualizado_en DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cambio_vigente (grupo_id, fecha, vigente_unico),
  KEY ix_cambio_hora_cambio (cambio_uuid),
  KEY ix_cambio_hora_fecha (grupo_id, fecha, estado),
  CONSTRAINT fk_cambio_hora_grupo FOREIGN KEY (grupo_id) REFERENCES grupo (id) ON DELETE RESTRICT,
  CONSTRAINT fk_cambio_hora_autor FOREIGN KEY (creado_por) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='HU23: cambios puntuales de la hora de salida, una fila por fecha (RN-S50, RN-S54)';
