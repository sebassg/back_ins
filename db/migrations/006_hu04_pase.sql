-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 006 · HU04 (pase QR del acudiente titular)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita; los cambios
--  posteriores van en 007_, 008_, etc.
--
--   · Un pase vale para UNA jornada (RN-S19) y se usa UNA vez (RN-S20).
--   · «Vencido» no es un estado guardado: se calcula con la hora de salida
--     efectiva del grupo (RN-S54), para que un cambio de hora (HU23-E3)
--     ajuste los pases ya emitidos sin tocar esta tabla.
--   · El código del QR NO se guarda: se deriva del `uuid` con una clave del
--     servidor. Quien lea la base no puede fabricar un pase, y el código no
--     lleva datos del menor.
--   · `titular_unico` sostiene un solo pase de titular no revocado por
--     estudiante, acudiente y jornada (HU04-E1: «si ya existe, es ese mismo»).
-- =============================================================================

CREATE TABLE IF NOT EXISTS pase_qr (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid           CHAR(36)        NOT NULL COLLATE utf8mb4_bin,
  estudiante_id  BIGINT UNSIGNED NOT NULL,
  acudiente_id   BIGINT UNSIGNED NOT NULL COMMENT 'El titular: porta el pase TITULAR o autorizó el de TERCERO',
  tipo           ENUM('TITULAR','TERCERO','EXCEPCION') NOT NULL COMMENT 'EXCEPCION lo usará HU15 (sin sprint definido)',
  jornada        DATE            NOT NULL COMMENT 'El único día en que vale, en la hora local de la institución',
  estado         ENUM('VIGENTE','USADO','REVOCADO') NOT NULL DEFAULT 'VIGENTE',
  usado_en       DATETIME(3)     NULL,
  revocado_en    DATETIME(3)     NULL,
  titular_unico  TINYINT UNSIGNED AS (IF(tipo = 'TITULAR' AND estado <> 'REVOCADO', 1, NULL)) PERSISTENT
                 COMMENT 'Solo existe para sostener uq_pase_titular',
  creado_en      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pase_uuid (uuid),
  UNIQUE KEY uq_pase_titular (estudiante_id, acudiente_id, jornada, titular_unico),
  KEY ix_pase_acudiente (acudiente_id, jornada),
  CONSTRAINT fk_pase_estudiante FOREIGN KEY (estudiante_id) REFERENCES estudiante (id) ON DELETE RESTRICT,
  CONSTRAINT fk_pase_acudiente FOREIGN KEY (acudiente_id) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='HU04, HU05: pases de retiro, uno por jornada y de un solo uso (RN-S19, RN-S20, RN-S23).';
