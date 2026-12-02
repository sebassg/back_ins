-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 003 · HU28 (crear una cuenta de personal con su rol)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita; los cambios
--  posteriores van en 004_, 005_, etc.
--
--  Agrega el usuario institucional: el identificador con el que el personal
--  (docente o administrativo) entra por la misma puerta que el acudiente, que
--  entra con su número de documento (HU28-E2, RN-S11).
--
--   · NULL para los acudientes: ellos no tienen usuario institucional.
--   · Collation binaria, como el documento y el correo; la aplicación lo guarda
--     en minúsculas para que «LGaviria» y «lgaviria» no sean dos cuentas.
--   · Único: dos funcionarios no pueden compartirlo. Que tampoco coincida con
--     el documento de otra persona lo verifica la aplicación al crear la cuenta,
--     porque son dos columnas distintas.
-- =============================================================================

ALTER TABLE usuario
  ADD COLUMN IF NOT EXISTS usuario_institucional VARCHAR(20) COLLATE utf8mb4_bin NULL
    COMMENT 'HU28: identificador de ingreso del personal, en minúsculas y con al menos una letra. NULL para acudientes'
    AFTER correo;

ALTER TABLE usuario
  ADD UNIQUE KEY IF NOT EXISTS uq_usuario_institucional (usuario_institucional);
