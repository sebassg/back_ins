-- =============================================================================
--  Retiro Seguro — I.E. Esteban Ochoa (Equipo 1.1)
--  Migración 008 · HU06 (validación y entrega en la portería)
--
--  Idempotente: se puede ejecutar varias veces sin error.
--  Forward-only: una vez aplicada, este archivo NO se edita.
--
--   · `entrega` es una bitácora inmutable (RNF-04, RN-S28): los triggers
--     rechazan UPDATE y DELETE. Una entrega mal registrada no se corrige aquí.
--   · Los datos del adulto se copian: la bitácora dice quién retiró al menor
--     ese día aunque después cambie su cuenta.
--   · `momento` lo pone el servidor, nunca el dispositivo.
--   · Un estudiante se entrega una vez por jornada: `uq_entrega_jornada` es la
--     garantía si dos docentes confirman a la vez.
-- =============================================================================

CREATE TABLE IF NOT EXISTS entrega (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid                CHAR(36)        NOT NULL COLLATE utf8mb4_bin,
  estudiante_id       BIGINT UNSIGNED NOT NULL,
  grupo_id            BIGINT UNSIGNED NOT NULL COMMENT 'El grupo del estudiante ese día',
  pase_id             BIGINT UNSIGNED NOT NULL,
  jornada             DATE            NOT NULL,
  tipo                ENUM('TITULAR','TERCERO','EXCEPCION') NOT NULL,
  adulto_nombre       VARCHAR(201)    NOT NULL,
  adulto_tipo_documento ENUM('CC','TI','RC','CE','PA','PEP') NOT NULL,
  adulto_documento    VARCHAR(20)     NOT NULL COLLATE utf8mb4_bin,
  parentesco          VARCHAR(20)     NOT NULL,
  validacion_manual   BOOLEAN         NOT NULL COMMENT 'HU06-E7: se digitó el documento en vez de escanear',
  documento_cotejado  BOOLEAN         NOT NULL COMMENT 'HU06-E3: la docente afirmó que cotejó el documento físico',
  docente_id          BIGINT UNSIGNED NOT NULL COMMENT 'Quien hizo la entrega',
  momento             DATETIME(3)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_entrega_uuid (uuid),
  UNIQUE KEY uq_entrega_pase (pase_id),
  UNIQUE KEY uq_entrega_jornada (estudiante_id, jornada),
  KEY ix_entrega_grupo (grupo_id, jornada),
  KEY ix_entrega_docente (docente_id, momento),
  CONSTRAINT fk_entrega_estudiante FOREIGN KEY (estudiante_id) REFERENCES estudiante (id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_grupo FOREIGN KEY (grupo_id) REFERENCES grupo (id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_pase FOREIGN KEY (pase_id) REFERENCES pase_qr (id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_docente FOREIGN KEY (docente_id) REFERENCES usuario (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='HU06: bitácora inmutable de entregas en la portería (RNF-04, RN-S28).';

CREATE OR REPLACE TRIGGER trg_entrega_no_update
BEFORE UPDATE ON entrega FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de entregas es inmutable, no admite UPDATE.';

CREATE OR REPLACE TRIGGER trg_entrega_no_delete
BEFORE DELETE ON entrega FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'RNF-04: la bitacora de entregas es inmutable, no admite DELETE.';
