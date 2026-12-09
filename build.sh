#!/usr/bin/env bash
# Build the upload package for extensions.gnome.org.
#
#   ./build.sh            validate and write dist/<uuid>.shell-extension.zip
#   ./build.sh --install  also install the package into the current user's session
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

SOURCES=(metadata.json extension.js prefs.js stylesheet.css lib icons schemas)
[ -f LICENSE ] && SOURCES+=(LICENSE)

fail() { echo "error: $*" >&2; exit 1; }
warn() { echo "warning: $*" >&2; }

for tool in python3 zip glib-compile-schemas; do
    command -v "$tool" >/dev/null || fail "$tool is required"
done

# --- metadata -------------------------------------------------------------
UUID=$(python3 - <<'PY'
import json, re, sys
try:
    meta = json.load(open('metadata.json'))
except Exception as e:
    sys.exit(f'error: metadata.json is not valid JSON: {e}')
for key in ('uuid', 'name', 'description', 'shell-version'):
    if not meta.get(key):
        sys.exit(f'error: metadata.json is missing "{key}"')
uuid = meta['uuid']
if not re.fullmatch(r'[A-Za-z0-9._-]+@[A-Za-z0-9._-]+', uuid):
    sys.exit(f'error: uuid "{uuid}" has characters extensions.gnome.org rejects')
if uuid.endswith('gnome.org'):
    sys.exit('error: uuid must not end with gnome.org')
if 'version' in meta:
    print('warning: remove "version" from metadata.json; extensions.gnome.org assigns it', file=sys.stderr)
if not meta.get('url'):
    print('warning: metadata.json has no "url" (link to the source repository)', file=sys.stderr)
print(uuid)
PY
)

# --- checks ---------------------------------------------------------------
[ -f LICENSE ] || warn "no LICENSE file; extensions.gnome.org requires a GPL-compatible licence"

SCHEMA_CHECK=$(mktemp -d)
trap 'rm -rf "$SCHEMA_CHECK" build' EXIT
glib-compile-schemas --strict --targetdir="$SCHEMA_CHECK" schemas \
    || fail "schema does not compile"

if command -v node >/dev/null; then
    while IFS= read -r file; do
        node --check --input-type=module < "$file" || fail "syntax error in $file"
    done < <(find extension.js prefs.js lib -name '*.js')
else
    warn "node not found; skipping JavaScript syntax check"
fi

# --- package --------------------------------------------------------------
rm -rf build
mkdir -p build dist
cp -r "${SOURCES[@]}" build/
# Shell 44+ compiles schemas itself; reviewers reject shipped binaries.
rm -f build/schemas/gschemas.compiled

ZIP="$PWD/dist/$UUID.shell-extension.zip"
rm -f "$ZIP"
(cd build && zip -qr -X "$ZIP" .)

echo "Built $ZIP ($(du -h "$ZIP" | cut -f1))"
unzip -Z1 "$ZIP" | sed 's/^/  /'

if [ "${1:-}" = "--install" ]; then
    gnome-extensions install --force "$ZIP"
    echo "Installed; log out and back in to load the new version."
fi
