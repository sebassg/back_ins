-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 009 · HU05 y HU23-E3 (correo opcional del tercero)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita.
--
--   · El tercero no tiene cuenta: su correo, si el titular lo deja, es la
--     única forma de avisarle que cambió la hora de salida de ese día.
--   · Opcional: las autorizaciones existentes quedan en NULL y, en ese caso,
--     se le pide al titular que le informe.
-- =============================================================================

ALTER TABLE autorizacion_tercero
  ADD COLUMN IF NOT EXISTS correo VARCHAR(150) NULL COLLATE utf8mb4_bin
    COMMENT 'Opcional: solo para avisarle un cambio de hora de ese día (HU23-E3)'
    AFTER parentesco;
