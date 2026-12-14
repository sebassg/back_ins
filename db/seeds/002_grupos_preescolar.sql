-- =============================================================================
--  Semilla · grupos de preescolar. Idempotente.
--
--  EP01 exige elegir el grupo del estudiante, así que la instalación trae los
--  dos grupos de transición para que haya con qué registrar desde el primer
--  arranque. Ajuste los nombres y la hora de salida a los de la institución
--  antes de instalar en el servidor real.
--
--  `docente_id` queda en NULL: la docente titular se asigna cuando exista su
--  cuenta. EP05 es la historia que gestiona la hora de salida.
-- =============================================================================

INSERT INTO grupo (nombre, jornada, hora_salida)
VALUES ('Transición A', 'MANANA', '12:00:00'),
       ('Transición B', 'MANANA', '12:00:00')
ON DUPLICATE KEY UPDATE hora_salida = grupo.hora_salida;

-- HU36: el horario semanal de los grupos de la instalación, lunes a viernes a
-- su hora de salida, vigente desde hoy. Solo para los grupos que todavía no
-- tienen horario, así que volver a ejecutar la semilla no lo duplica.
INSERT INTO grupo_horario (grupo_id, dia_semana, hora_salida, vigente_desde)
SELECT g.id, d.dia, g.hora_salida, DATE(g.creado_en)
  FROM grupo g
  JOIN (SELECT 1 AS dia UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5) d
 WHERE NOT EXISTS (SELECT 1 FROM grupo_horario h WHERE h.grupo_id = g.id);
