#!/usr/bin/env bash
# =============================================================================
#  Punto de entrada del contenedor del API de Retiro Seguro.
#
#  Hace dos cosas, en este orden:
#    1. aplica el esquema y las semillas con db/install.sh, y
#    2. arranca la API reemplazando este proceso (exec).
#
#  Por qué existe: el esquema vive en db/migrations/*.sql y es la única fuente
#  de verdad. En src/database/database.module.ts, `synchronize` y
#  `migrationsRun` están en false, así que la aplicación nunca crea ni altera
#  una tabla. Sin este paso, una imagen recién desplegada arranca contra una
#  base vacía y falla.
#
#  Uso:  se invoca solo, como ENTRYPOINT de la imagen. El comando a arrancar
#        llega como argumentos (el CMD del Dockerfile); sin argumentos usa
#        `node dist/main.js`.
#
#  Variables propias:
#    APLICAR_MIGRACIONES         true (por omisión) aplica el esquema antes de
#                                arrancar; false solo arranca la API, para
#                                quien aplique el esquema por fuera.
#    ESPERA_DB_INTENTOS          intentos de conexión antes de rendirse (30).
#    ESPERA_DB_SEGUNDOS          segundos entre intentos (2). 30x2 = 60 s.
#    CANDADO_MIGRACIONES         nombre del candado de MariaDB.
#    CANDADO_MIGRACIONES_ESPERA  segundos que se espera el candado (300).
#
#  Variables de la base: las mismas que db/install.sh — DB_HOST, DB_PORT,
#  DB_NAME, DB_ROOT_USER, DB_ROOT_PASSWORD. Aquí se repiten los mismos
#  valores por omisión que ese script, para que ambos hablen con la misma
#  base; si cambian allá, cambian aquí.
#
#  db/install.sh es idempotente (CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE
#  TRIGGER, INSERT ... ON DUPLICATE KEY UPDATE), así que volver a ejecutarlo en
#  cada arranque es seguro.
# =============================================================================
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Igual que db/install.sh: si hay un .env montado, manda él. Se lee aquí
# también para que la espera y el candado usen la misma base que el script.
if [[ -f "$RAIZ/.env" ]]; then
  set -a; source "$RAIZ/.env"; set +a
fi

APLICAR_MIGRACIONES="${APLICAR_MIGRACIONES:-true}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-retiro_seguro}"
USUARIO="${DB_ROOT_USER:-root}"
CLAVE="${DB_ROOT_PASSWORD:-${DB_PASSWORD:-}}"

ESPERA_DB_INTENTOS="${ESPERA_DB_INTENTOS:-30}"
ESPERA_DB_SEGUNDOS="${ESPERA_DB_SEGUNDOS:-2}"
CANDADO_MIGRACIONES="${CANDADO_MIGRACIONES:-retiro_seguro_migraciones}"
CANDADO_MIGRACIONES_ESPERA="${CANDADO_MIGRACIONES_ESPERA:-300}"

# El cliente de mariadb viene en la imagen. --connect-timeout evita que un
# host inalcanzable deje el intento colgado hasta el plazo del sistema.
cliente() {
  mariadb --protocol=TCP -h "$DB_HOST" -P "$DB_PORT" -u "$USUARIO" \
    ${CLAVE:+-p"$CLAVE"} --connect-timeout=5 "$@"
}

# --- 1. Esperar a que la base responda ---------------------------------------
# db/install.sh falla si MariaDB todavía está arrancando, y en un despliegue
# el contenedor de la base y el del API arrancan a la vez. El bucle está
# acotado: no se espera indefinidamente.
esperar_base() {
  local intento=1
  while (( intento <= ESPERA_DB_INTENTOS )); do
    if cliente -e "SELECT 1;" >/dev/null 2>&1; then
      echo "==> La base responde en $DB_HOST:$DB_PORT (intento $intento)"
      return 0
    fi
    echo "==> Esperando a la base en $DB_HOST:$DB_PORT ($intento/$ESPERA_DB_INTENTOS)"
    sleep "$ESPERA_DB_SEGUNDOS"
    (( intento++ ))
  done
  echo "La base en $DB_HOST:$DB_PORT no respondió tras $ESPERA_DB_INTENTOS intentos de $ESPERA_DB_SEGUNDOS s." >&2
  echo "Revise DB_HOST, DB_PORT y DB_ROOT_USER/DB_ROOT_PASSWORD, o que el servicio de la base esté arriba." >&2
  return 1
}

# --- 2. Candado para que dos réplicas no apliquen a la vez -------------------
# El riesgo: con varias réplicas, dos contenedores arrancan juntos y los dos
# ejecutan db/install.sh. El script es idempotente, pero no es seguro en
# paralelo: dos `CREATE OR REPLACE TRIGGER` simultáneos dejan la tabla un
# instante sin el disparador que la hace inmutable (RNF-04), y dos
# `INSERT ... ON DUPLICATE KEY UPDATE` sobre la misma fila pueden abrazarse.
#
# Se resuelve con GET_LOCK() de MariaDB: es un candado del servidor, no
# necesita tabla nueva y se suelta solo si el contenedor muere, porque vive en
# la conexión. Y justamente por vivir en la conexión, esa conexión tiene que
# seguir abierta mientras install.sh corre: de ahí el coproceso, que mantiene
# una sesión del cliente viva y recibe las consultas por su entrada estándar.
# --unbuffered hace que el cliente vacíe su buffer tras cada consulta, que es
# lo que permite leer la respuesta de GET_LOCK sin cerrar la sesión.
FD_CANDADO_ESCRITURA=""
PID_CANDADO=""

tomar_candado() {
  local respuesta=""
  coproc CANDADO { cliente --batch --skip-column-names --unbuffered 2>/dev/null; }
  FD_CANDADO_ESCRITURA="${CANDADO[1]}"
  PID_CANDADO="$CANDADO_PID"

  if ! echo "SELECT GET_LOCK('$CANDADO_MIGRACIONES', $CANDADO_MIGRACIONES_ESPERA);" >&"${CANDADO[1]}"; then
    echo "==> Aviso: no se pudo abrir la sesión del candado; se aplica sin candado." >&2
    soltar_candado
    return 0
  fi

  # GET_LOCK se queda esperando en el servidor hasta su propio plazo; el
  # margen extra es para no cortar la lectura antes que el servidor responda.
  if ! read -r -t "$(( CANDADO_MIGRACIONES_ESPERA + 15 ))" respuesta <&"${CANDADO[0]}"; then
    echo "==> Aviso: el candado $CANDADO_MIGRACIONES no respondió; se aplica sin candado." >&2
    echo "    db/install.sh es idempotente, así que esto no corrompe nada, pero si hay" >&2
    echo "    varias réplicas podrían aplicar el esquema a la vez." >&2
    soltar_candado
    return 0
  fi

  case "$respuesta" in
    1)
      echo "==> Candado $CANDADO_MIGRACIONES tomado"
      return 0
      ;;
    0)
      echo "Otro contenedor retuvo el candado $CANDADO_MIGRACIONES más de $CANDADO_MIGRACIONES_ESPERA s." >&2
      echo "No se aplica el esquema ni se arranca la API: el orquestador debe reintentar." >&2
      soltar_candado
      return 1
      ;;
    *)
      echo "==> Aviso: GET_LOCK devolvió «$respuesta»; se aplica sin candado." >&2
      soltar_candado
      return 0
      ;;
  esac
}

# Suelta el candado y cierra la sesión. Es idempotente y se llama también
# desde la trampa de salida: si install.sh falla, el candado no queda tomado.
# Hay que llamarlo ANTES del exec final, porque `exec` no dispara la trampa
# EXIT y el coproceso quedaría vivo reteniendo el candado.
soltar_candado() {
  [[ -n "$PID_CANDADO" ]] || return 0
  if [[ -n "$FD_CANDADO_ESCRITURA" ]]; then
    echo "SELECT RELEASE_LOCK('$CANDADO_MIGRACIONES');" >&"$FD_CANDADO_ESCRITURA" 2>/dev/null || true
    # Cerrar el descriptor le da EOF al cliente, que termina y suelta la
    # conexión; con ella se soltaría el candado aun sin el RELEASE_LOCK.
    exec {FD_CANDADO_ESCRITURA}>&- || true
  fi
  wait "$PID_CANDADO" 2>/dev/null || true
  FD_CANDADO_ESCRITURA=""
  PID_CANDADO=""
}

trap soltar_candado EXIT

# --- Arranque -----------------------------------------------------------------
if [[ "$APLICAR_MIGRACIONES" == "true" ]]; then
  echo "==> APLICAR_MIGRACIONES=true: se aplica el esquema antes de arrancar"
  esperar_base
  tomar_candado
  bash "$RAIZ/db/install.sh"
  soltar_candado
else
  echo "==> APLICAR_MIGRACIONES=$APLICAR_MIGRACIONES: no se aplica el esquema, solo se arranca la API"
fi

# El comando llega como argumentos (el CMD de la imagen). Sin argumentos, el
# de siempre.
if (( $# == 0 )); then
  set -- node dist/main.js
fi

# `exec` es importante: así el proceso de Node queda como PID 1 y recibe las
# señales de parada, que es lo que app.enableShutdownHooks() necesita para
# cerrar limpio. Sin exec, bash se queda en medio y Node nunca ve el SIGTERM.
echo "==> Arrancando: $*"
exec "$@"
