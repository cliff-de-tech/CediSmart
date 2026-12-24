#!/usr/bin/env bash
set -euo pipefail
# Build 4's compatible updater, without Release 2 daily UX or native changes.
BASE=d50312d30761b4b201870c8966372e3bc2455595
# Pin the tested Release 3 compatibility sources. Later 2.2.0 UI releases
# may depend on files or features that do not exist in 2.1.0.
SOURCE=1c3a161de790e5d7d8415996be069d1630220045
root=$(git rev-parse --show-toplevel)
cd "$root/cedismart-mobile"
patchdir=$(mktemp -d)
trap 'rm -rf "$patchdir"' EXIT
files=(App.tsx src/services/appUpdates.ts src/components/shared/UpdateProgress.tsx src/screens/settings/SettingsScreen.tsx tests/updates.test.cjs)
git fetch --depth 1 origin "$SOURCE"
for file in "${files[@]}"; do
  mkdir -p "$patchdir/$(dirname "$file")"
  git show "$SOURCE:cedismart-mobile/$file" > "$patchdir/$file"
done
git fetch --depth 1 origin "$BASE"
git switch --detach "$BASE"
for file in "${files[@]}"; do cp "$patchdir/$file" "$file"; done
python3 - <<'PYCODE'
import json
from pathlib import Path
config = json.loads(Path('app.json').read_text())['expo']
assert config['version'] == '2.1.0' and config['android']['versionCode'] == 4
assert config['runtimeVersion']['policy'] == 'appVersion'
lock = json.loads(Path('package-lock.json').read_text())
assert lock['packages']['node_modules/expo-file-system']['version'] == '58.0.11'
notes = Path('src/components/shared/ActivityCenter.tsx')
text = notes.read_text()
assert 'const changes = [' in text
notes.write_text(text.replace('const changes = [', """const changes = [
  ['Pause and resume Android updates', 'Pause and continue from the progress card or Settings. Interrupted downloads recover saved progress when reconnecting or reopening CediSmart.'],
  ['One clear update action', 'Download, pause, resume, restart or install from the update card. Completed downloads stay saved if you leave or cancel installation.'],
  ['Faster APK verification', 'Android checks the checksum and signing certificate directly. Choose Install Update to retry without redownloading.'],""", 1))
PYCODE
