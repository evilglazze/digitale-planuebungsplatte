#!/bin/sh
set -u
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
cd "$SCRIPT_DIR" || exit 1
info() { printf '\n[INFO] %s\n' "$1"; }
fail() { printf '\n[FEHLER] %s\n' "$1" >&2; printf 'Druecke Enter zum Beenden ... '; read _dummy; exit 1; }
command -v node >/dev/null 2>&1 || fail "Node.js wurde nicht gefunden. Bitte Node.js 20 oder neuer installieren."
NODE_MAJOR=$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null) || fail "Die Node.js-Version konnte nicht ermittelt werden."
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js ist zu alt ($(node -v)). Benoetigt wird Version 20 oder neuer."
[ -f package.json ] || fail "package.json fehlt."
[ -f server/server.js ] || fail "server/server.js fehlt."
if ! node -e "require.resolve('ws')" >/dev/null 2>&1; then
  fail "Das mitgelieferte Modul 'ws' fehlt. Bitte das neue ZIP erneut vollstaendig entpacken; node_modules/ws muss vorhanden sein."
fi
info "Abhaengigkeiten: vollstaendig; kein npm-Download erforderlich"
info "Node.js: $(node -v)"
info "Starte die Digitale Planuebungsplatte ..."
printf '\nIm Browser oeffnen: http://localhost:8080\nZum Beenden Strg+C druecken.\n\n'
exec node server/starter.js
