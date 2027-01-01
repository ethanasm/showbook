#!/usr/bin/env bash
# Boots a simulator, installs the built app and runs launch.yaml against the
# stub API. Called twice by .github/workflows/mobile-ios.yml.
#   run.sh <iOS major version> <showbook-app.tgz>
set -euo pipefail

IOS=$1
APP_TGZ=$2
cd "$(dirname "$0")/../.."
export MAESTRO_DRIVER_STARTUP_TIMEOUT=180000

finish() {
  kill "${STUB:-}" 2>/dev/null || true
  report_waits || true
  mkdir -p /tmp/shots/crashes
  cp ~/Library/Logs/DiagnosticReports/Showbook* /tmp/shots/crashes/ 2>/dev/null || true
  if compgen -G '/tmp/shots/crashes/*' > /dev/null; then
    echo "::warning::The app left a crash report on iOS $IOS"
    head -c 6000 /tmp/shots/crashes/* || true
  fi
}
# How long the first screen and the one after signing in took, from Maestro's own
# timing of those steps. A slow one still passes, because it can be the Mac, but a
# long freeze gets noticed.
report_waits() {
  local file name step ms
  while IFS= read -r file; do
    while IFS='|' read -r name step; do
      ms=$(jq -r --arg step "$step" 'map(select(.command[$step])) | first | .metadata.duration // empty' "$file") || continue
      [ -n "$ms" ] || continue
      echo "$name on iOS $IOS: $((ms / 1000)) s after the step before it"
      if [ "$ms" -gt 30000 ]; then
        echo "::warning::$name took $((ms / 1000)) seconds on iOS $IOS"
      fi
    done <<'STEPS'
First screen|scrollUntilVisible
Signing in|assertConditionCommand
STEPS
  done < <(find /tmp/shots -name commands.json 2>/dev/null)
}
trap finish EXIT

xcrun simctl list runtimes
# The newest installed runtime of this major version, first numbered
# iPhone on it. Runtimes built for one device (iOS-27-2-iPhone19-4)
# and the folding iPhone are left out.
UDID=$(xcrun simctl list devices available -j | jq -r --arg v 'iOS-'"$IOS"'-[0-9]+$' '
  .devices | to_entries | map(select((.key | test($v)) and (.value | any(.name | test("^iPhone [0-9]")))))
  | sort_by(.key | split("-") | map(tonumber? // 0)) | (last | .value // [])
  | map(select(.name | test("^iPhone [0-9]"))) | first | .udid // empty')
test -n "$UDID" || { echo "::error::No iPhone simulator with iOS $IOS"; exit 1; }
xcrun simctl bootstatus "$UDID" -b
tar -xzf "$APP_TGZ" -C /tmp
xcrun simctl install "$UDID" /tmp/Showbook.app

npx tsx e2e/ios-smoke/stub-api.ts 3004 &
STUB=$!
# Hosted Macs can take most of a minute to start Node right after a simulator boots.
curl -s -o /dev/null --retry 90 --retry-delay 2 --retry-connrefused http://localhost:3004/ || {
  echo "::error::The stub API did not start"; exit 1; }
mkdir -p /tmp/shots
launch_check() {
  maestro --device "$UDID" test --debug-output /tmp/maestro --test-output-dir /tmp/shots e2e/ios-smoke/launch.yaml
}
# Hosted Macs draw the Map tab in software. That can stall the simulator
# until Maestro's own driver gives up on a screenshot and exits. Only
# that failure gets a second try; a failed step or a crash report from
# the app never does. An app that hangs without a report looks the same
# as a slow Mac, so that would get one too.
launch_check || {
  if grep -rqs --include=commands.json '"status" : "FAILED"' /tmp/shots; then exit 1; fi
  if compgen -G "$HOME/Library/Logs/DiagnosticReports/Showbook*" > /dev/null; then exit 1; fi
  grep -rqs --include='xctest_runner_*.log' 'Timed out while requesting screenshot' /tmp/shots || exit 1
  echo "::warning::Maestro's driver stopped answering, so the check runs once more"
  xcrun simctl shutdown "$UDID" || true
  xcrun simctl bootstatus "$UDID" -b
  launch_check
}
