-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 004 · HU36–HU38 (grupos con horario semanal) y HU32 (titular)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita; los cambios
--  posteriores van en 005_, 006_, etc.
--
--  Un grupo ya no tiene una sola hora de salida: tiene un horario semanal, una
--  hora por día de clase (HU36-E1, RN-S55). El horario es VERSIONADO porque
--  HU38-E2 hace regir el horario nuevo desde el día siguiente sin cambiar los
--  días pasados ni el de hoy: cada fila dice desde cuándo rige y, cuando la
--  reemplaza otra, hasta cuándo. Así la hora de cualquier fecha pasada se
--  puede reconstruir (RN-S54), y nada se borra (RN-S16).
--
--   · `grupo.hora_salida` se conserva como hora de REFERENCIA (la más
--     frecuente del horario vigente): la escribe la aplicación al crear y al
--     cambiar el horario. Quien necesite la hora de un día concreto lee
--     `grupo_horario`, no esta columna.
--   · `grupo.jornada` conserva su valor por omisión; ninguna pantalla la pide.
--   · El nombre es único sin distinguir mayúsculas ni espacios de sobra
--     (HU36-E2): la collation utf8mb4_unicode_ci de `uq_grupo_nombre` ya
--     ignora mayúsculas y tildes, y la aplicación guarda el nombre con los
--     espacios normalizados.
--   · El historial del grupo (HU38-E3, HU32-E3) vive en `auditoria`, que es
--     inmutable (RNF-04); no hace falta otra tabla.
-- =============================================================================

ALTER TABLE grupo
  ADD COLUMN IF NOT EXISTS creado_por BIGINT UNSIGNED NULL
    COMMENT 'HU36-E1: quién creó el grupo. NULL en los grupos de la instalación (semilla)'
    AFTER docente_id;

-- La llave foránea se agrega solo si no existe (ADD CONSTRAINT no admite IF NOT EXISTS en todas las versiones).
SET @existe := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
                 WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'grupo'
                   AND CONSTRAINT_NAME = 'fk_grupo_creado_por');
SET @sql := IF(@existe = 0,
  'ALTER TABLE grupo ADD CONSTRAINT fk_grupo_creado_por FOREIGN KEY (creado_por) REFERENCES usuario (id) ON DELETE RESTRICT',
  'DO 0');
PREPARE paso FROM @sql; EXECUTE paso; DEALLOCATE PREPARE paso;

ALTER TABLE grupo
  MODIFY COLUMN hora_salida TIME NOT NULL
    COMMENT 'Hora de referencia: la más frecuente del horario vigente. La hora de un día concreto sale de grupo_horario (RN-S54)';

ALTER TABLE grupo
  MODIFY COLUMN docente_id BIGINT UNSIGNED NULL
    COMMENT 'Docente titular (rol DOCENTE, cuenta activa: HU32-E2, validado en la aplicación). NULL: el grupo aún no tiene titular';

-- -----------------------------------------------------------------------------
-- grupo_horario — una fila por grupo, día de la semana y vigencia.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS grupo_horario (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  grupo_id      BIGINT UNSIGNED NOT NULL,
  dia_semana    TINYINT UNSIGNED NOT NULL COMMENT 'ISO 8601: 1 es lunes, 6 es sábado. El domingo (7) no se ofrece',
  hora_salida   TIME            NOT NULL,
  vigente_desde DATE            NOT NULL COMMENT 'Primer día en que rige. Al crear, el día de creación; al cambiar (HU38-E2), mañana',
  vigente_hasta DATE            NULL     COMMENT 'Último día en que rigió. NULL mientras sea el horario vigente o programado',
  creado_por    BIGINT UNSIGNED NULL     COMMENT 'NULL en el horario que trajo la migración o la semilla',
  creado_en     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_grupo_horario_vigencia (grupo_id, vigente_desde, vigente_hasta),
  CONSTRAINT ck_grupo_horario_dia CHECK (dia_semana BETWEEN 1 AND 7),
  CONSTRAINT ck_grupo_horario_rango CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde),
  CONSTRAINT fk_grupo_horario_grupo FOREIGN KEY (grupo_id) REFERENCES grupo (id) ON DELETE RESTRICT,
  CONSTRAINT fk_grupo_horario_autor FOREIGN KEY (creado_por) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='HU36–HU38: horario semanal versionado de cada grupo (RN-S54, RN-S55, RN-S56)';

-- Los grupos que ya existían reciben su horario: lunes a viernes a su hora de
-- salida de siempre, vigente desde su creación. Solo los que no tienen
-- ninguna fila, para que volver a ejecutar el script no duplique nada.
INSERT INTO grupo_horario (grupo_id, dia_semana, hora_salida, vigente_desde)
SELECT g.id, d.dia, g.hora_salida, DATE(g.creado_en)
  FROM grupo g
  JOIN (SELECT 1 AS dia UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5) d
 WHERE NOT EXISTS (SELECT 1 FROM grupo_horario h WHERE h.grupo_id = g.id);
