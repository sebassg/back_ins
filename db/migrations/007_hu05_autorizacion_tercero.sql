-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 007 · HU05 (autorización temporal a un tercero)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita.
--
--   · Los datos del tercero van en la autorización y no en una tabla aparte:
--     son la constancia de lo que el titular declaró ese día. Compartir una
--     fila entre familias dejaría que una cambiara el nombre que ve la otra.
--   · Cada autorización nace con su pase temporal (`pase_id`), válido solo
--     para `fecha` (RN-S23).
--   · `vigente_unico` impide autorizar dos veces a la misma persona para el
--     mismo estudiante y día. Dos personas distintas sí se pueden autorizar.
-- =============================================================================

CREATE TABLE IF NOT EXISTS autorizacion_tercero (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid             CHAR(36)        NOT NULL COLLATE utf8mb4_bin,
  estudiante_id    BIGINT UNSIGNED NOT NULL,
  otorgada_por     BIGINT UNSIGNED NOT NULL COMMENT 'El acudiente titular (RN-S26)',
  pase_id          BIGINT UNSIGNED NOT NULL,
  fecha            DATE            NOT NULL,
  nombres          VARCHAR(100)    NOT NULL,
  apellidos        VARCHAR(100)    NOT NULL,
  tipo_documento   ENUM('CC','CE','PA','PEP') NOT NULL DEFAULT 'CC' COMMENT 'Un tercero es un adulto',
  numero_documento VARCHAR(20)     NOT NULL COLLATE utf8mb4_bin COMMENT 'Se coteja con el documento físico en la portería (RN-S24)',
  parentesco       ENUM('MADRE','PADRE','ABUELO','TIO','HERMANO','TUTOR_LEGAL','OTRO') NOT NULL,
  estado           ENUM('VIGENTE','USADA','CANCELADA') NOT NULL DEFAULT 'VIGENTE',
  vigente_unico    TINYINT UNSIGNED AS (IF(estado = 'VIGENTE', 1, NULL)) PERSISTENT
                   COMMENT 'Solo existe para sostener uq_autorizacion_vigente',
  cancelada_en     DATETIME(3)     NULL,
  creado_en        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_autorizacion_uuid (uuid),
  UNIQUE KEY uq_autorizacion_pase (pase_id),
  UNIQUE KEY uq_autorizacion_vigente (estudiante_id, fecha, numero_documento, vigente_unico),
  KEY ix_autorizacion_otorgada (otorgada_por, fecha),
  KEY ix_autorizacion_documento (numero_documento, fecha),
  CONSTRAINT fk_autorizacion_tercero_estudiante FOREIGN KEY (estudiante_id) REFERENCES estudiante (id) ON DELETE RESTRICT,
  CONSTRAINT fk_autorizacion_tercero_titular FOREIGN KEY (otorgada_por) REFERENCES usuario (id) ON DELETE RESTRICT,
  CONSTRAINT fk_autorizacion_tercero_pase FOREIGN KEY (pase_id) REFERENCES pase_qr (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='HU05: autorizaciones de un día para que un tercero recoja al estudiante.';
