#!/usr/bin/env bash
# Runs webtrees with this module in a container, imports the Ancestry-style
# sample tree, and checks every endpoint over HTTP.
#
# Usage: webtrees-module/tests/integration.sh /path/to/webtrees
#   The webtrees folder must have its PHP dependencies installed (vendor/).
#   It is copied to a temporary folder; the original is never changed.
#
# Environment:
#   IMAGE    container image with PHP and webtrees' extensions
#            (default: openroots-webtrees-test, built from tests/Containerfile)
#   ENGINE   podman or docker (default: podman if installed)
set -euo pipefail

WEBTREES_DIR=${1:?usage: integration.sh /path/to/webtrees}
IMAGE=${IMAGE:-openroots-webtrees-test}
ENGINE=${ENGINE:-$(command -v podman >/dev/null && echo podman || echo docker)}

HERE=$(cd "$(dirname "$0")" && pwd)
MODULE_DIR=$(dirname "$HERE")
REPO_DIR=$(dirname "$MODULE_DIR")

if [ ! -f "$WEBTREES_DIR/vendor/autoload.php" ]; then
    echo "error: $WEBTREES_DIR has no vendor/ folder; run composer install there first" >&2
    exit 2
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# A disposable copy of webtrees with the module installed.
tar -C "$WEBTREES_DIR" --exclude=.git --exclude=node_modules --exclude='data/*.sqlite' --exclude=data/config.ini.php -cf - . | tar -C "$WORK" -xf -
mkdir -p "$WORK/modules_v4/openroots_api"
cp -r "$MODULE_DIR/module.php" "$MODULE_DIR/src" "$WORK/modules_v4/openroots_api/"
cp "$REPO_DIR/examples/ancestry-style-sample.ged" "$WORK/sample.ged"

TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
PASSWORD=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
TOKEN_SHA256=$(printf '%s' "$TOKEN" | sha256sum | cut -d' ' -f1)

"$ENGINE" run --rm -v "$WORK:/app:Z" -v "$HERE:/tests:ro,Z" -w /app \
    -e TOKEN="$TOKEN" -e TOKEN_SHA256="$TOKEN_SHA256" -e PASSWORD="$PASSWORD" \
    "$IMAGE" bash -euo pipefail -c '
        php index.php config-ini --dbtype=sqlite --dbname=test --base-url=http://127.0.0.1:8080 --no-rewrite-urls >/dev/null

        # webtrees creates its tables on the first web request.
        php -S 127.0.0.1:8080 index.php >/tmp/server.log 2>&1 &
        for _ in $(seq 1 50); do php -r "exit(@fsockopen(\"127.0.0.1\", 8080) ? 0 : 1);" && break; sleep 0.2; done
        php -r "file_get_contents(\"http://127.0.0.1:8080/index.php\", false, stream_context_create([\"http\" => [\"ignore_errors\" => true, \"header\" => \"User-Agent: OpenRootsGraph-tests/0.1\"]]));"

        php index.php tree demo --create --title "Demo tree" >/dev/null
        php index.php tree-import demo /app/sample.ged >/dev/null 2>&1
        php index.php user apiuser --create --real-name "API user" --email api@example.test --password "$PASSWORD" >/dev/null
        php index.php user-setting apiuser canadmin 1 >/dev/null
        php index.php user memberuser --create --real-name "Member" --email member@example.test --password "$PASSWORD" >/dev/null
        php index.php user-tree-setting memberuser demo canedit access >/dev/null
        php index.php user editoruser --create --real-name "Editor" --email editor@example.test --password "$PASSWORD" >/dev/null
        php index.php user-tree-setting editoruser demo canedit edit >/dev/null

        # Show names of private people to managers only (webtrees default: members).
        php index.php tree-setting demo SHOW_LIVING_NAMES 0 >/dev/null

        # Simulate a name index built by an admin web upload, which keeps the names
        # of restricted people, so search must filter them for other users.
        php -r "\$db = new PDO(\"sqlite:data/test.sqlite\"); \$db->exec(\"UPDATE name SET n_full = \x27Casey Example\x27, n_type = \x27NAME\x27 WHERE n_id = \x27I100000000003\x27\");"

        # Make the tree private, so the API must resolve it as its own user.
        php -r "\$db = new PDO(\"sqlite:data/test.sqlite\"); \$db->exec(\"UPDATE gedcom SET private = 1 WHERE gedcom_name = \x27demo\x27\");"

        printf "; <?php return; ?>\ntoken_sha256 = \"%s\"\nuser = \"apiuser\"\n" "$TOKEN_SHA256" > data/openroots-api.ini.php

        status=0
        php /tests/integration.php http://127.0.0.1:8080 "$TOKEN" || status=$?
        if [ "$status" -ne 0 ]; then echo "--- server log"; tail -40 /tmp/server.log; fi
        exit "$status"
    '
