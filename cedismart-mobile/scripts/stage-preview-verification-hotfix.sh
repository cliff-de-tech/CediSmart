#!/usr/bin/env bash
set -euo pipefail
# Build 4's last compatible OTA, not the new runtime's daily-UX screens.
BASE=d50312d30761b4b201870c8966372e3bc2455595
root=$(git rev-parse --show-toplevel)
cd "$root/cedismart-mobile"
patchdir=$(mktemp -d)
trap 'rm -rf "$patchdir"' EXIT
cp src/services/appUpdates.ts tests/updates.test.cjs "$patchdir/"
git fetch --depth 1 origin "$BASE"
git switch --detach "$BASE"
cp "$patchdir/appUpdates.ts" src/services/appUpdates.ts
cp "$patchdir/updates.test.cjs" tests/updates.test.cjs
python3 - <<'PY'
import json
from pathlib import Path
config = json.loads(Path('app.json').read_text())['expo']
assert config['version'] == '2.1.0' and config['android']['versionCode'] == 4
assert config['runtimeVersion']['policy'] == 'appVersion'
notes = Path('src/components/shared/ActivityCenter.tsx')
text = notes.read_text()
assert 'const changes = [' in text
notes.write_text(text.replace('const changes = [', '''const changes = [
  ['Faster APK verification', 'Android checks the checksum and signing certificate directly. Restarting can recover a complete download interrupted during verification. Choose Install Update to retry without redownloading.'],''', 1))
PY
