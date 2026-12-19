#!/usr/bin/env bash
# Build a real iPhone/iPad Release archive; upload is a separate explicit action.
set +x
set -euo pipefail
umask 077

usage() {
  cat <<'USAGE'
Usage: bash apps/mobile/scripts/ios-app-store.sh BUILD_NUMBER [MODE]

Default          Build a signed archive and export an App Store IPA locally.
--archive-only   Build and verify a signed archive without exporting it.
--export-only    Export the existing signed archive for this build number.
--upload         Upload the existing signed archive to App Store Connect.
--unsigned       Build an unsigned Release archive for compilation validation.

Required: macOS, full Xcode 26.2+, iOS SDK 26.2+, Python 3, Node 22+,
          pnpm 9.15.0 and dependencies installed with the frozen lockfile.
Signed operations require BULLE_APPLE_TEAM_ID and use the account already
signed in to Xcode by default.
Optional API authentication: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH.
The .p8 key must be outside all Git repositories and synced folders.

BB_IOS_RELEASE_ROOT may select an absolute output directory outside Git repos.
Default: ~/Library/Developer/Xcode/Archives/BulleBrowser
Version is 1.0; bundle is com.bullebrowser.mobile.
USAGE
}

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

if [[ "${1:-}" == '--help' || "${1:-}" == '-h' ]]; then
  usage
  exit 0
fi
[[ $# -ge 1 && $# -le 2 ]] || { usage >&2; exit 2; }
BUILD_NUMBER=$1
MODE=${2:---export}
[[ "$BUILD_NUMBER" =~ ^[1-9][0-9]*([.](0|[1-9][0-9]*)){0,2}$ ]] ||
  die 'Build number must be one to three numeric components, without leading zeros.'
case "$MODE" in
  --export|--archive-only|--export-only|--upload|--unsigned) ;;
  *) die 'Unknown mode. Run with --help for supported commands.' ;;
esac

# Run this before creating output folders or regenerating the native project.
[[ "$(uname -s)" == 'Darwin' ]] ||
  die 'An iOS archive requires macOS with full Xcode. No build or upload was started.'
for tool in xcodebuild xcrun python3 git; do
  command -v "$tool" >/dev/null 2>&1 || die "Required tool is missing: $tool"
done
[[ -x /usr/libexec/PlistBuddy ]] || die 'The macOS PlistBuddy tool is unavailable.'
XCODE_VERSION=$(xcodebuild -version | awk '/^Xcode / { print $2 }')
IOS_SDK_VERSION=$(xcrun --sdk iphoneos --show-sdk-version)
python3 - "$XCODE_VERSION" "$IOS_SDK_VERSION" <<'PY'
import re
import sys
for label, raw in zip(("Xcode", "iOS SDK"), sys.argv[1:]):
    parts = [int(value) for value in re.findall(r"\d+", raw)[:2]]
    version = tuple((parts + [0, 0])[:2])
    if version < (26, 2):
        raise SystemExit(f"Error: {label} 26.2 or newer is required.")
PY

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../../.." && pwd)
MOBILE_ROOT="$REPO_ROOT/apps/mobile"
PROJECT="$MOBILE_ROOT/ios/App/App.xcodeproj"
SOURCE_INFO="$MOBILE_ROOT/ios/App/App/Info.plist"
EXPORT_OPTIONS="$MOBILE_ROOT/native/ios/ExportOptions-AppStore.plist"
VERSION='1.0'
BUNDLE_ID='com.bullebrowser.mobile'
TEAM_ID=${BULLE_APPLE_TEAM_ID:-}
if [[ "$MODE" != '--unsigned' ]]; then
  [[ "$TEAM_ID" =~ ^[A-Z0-9]{10}$ ]] ||
    die 'Set BULLE_APPLE_TEAM_ID to the organization team that owns this app.'
fi
cd "$REPO_ROOT"

RELEASE_ROOT=$(python3 - "${BB_IOS_RELEASE_ROOT:-$HOME/Library/Developer/Xcode/Archives/BulleBrowser}" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1]).expanduser()
if not path.is_absolute():
    raise SystemExit("Error: BB_IOS_RELEASE_ROOT must be an absolute directory.")
path = path.resolve()
if any((parent / ".git").exists() for parent in (path, *path.parents)):
    raise SystemExit("Error: Keep archives, IPA files and distribution logs outside Git repositories.")
print(path)
PY
)
BUILD_DIR="$RELEASE_ROOT/$VERSION-$BUILD_NUMBER"
ARCHIVE="$BUILD_DIR/BulleBrowser.xcarchive"
EXPORT_DIR="$BUILD_DIR/export"
AUTH_ARGS=(-allowProvisioningUpdates)

if [[ -n "${ASC_KEY_ID:-}${ASC_ISSUER_ID:-}${ASC_KEY_PATH:-}" ]]; then
  [[ "$MODE" != '--unsigned' ]] || die 'Unset API credentials for unsigned validation.'
  [[ -n "${ASC_KEY_ID:-}" && -n "${ASC_ISSUER_ID:-}" && -n "${ASC_KEY_PATH:-}" ]] ||
    die 'API authentication requires ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH together.'
  ASC_KEY_PATH=$(python3 - <<'PY'
import os
from pathlib import Path
path = Path(os.environ["ASC_KEY_PATH"]).expanduser()
if not path.is_absolute():
    raise SystemExit("Error: The API key path must be absolute.")
try:
    path = path.resolve(strict=True)
except (OSError, RuntimeError):
    raise SystemExit("Error: The external API key file is unavailable.") from None
if not path.is_file() or path.suffix != ".p8" or not os.access(path, os.R_OK):
    raise SystemExit("Error: A readable external .p8 key file is required.")
if any((parent / ".git").exists() for parent in path.parents):
    raise SystemExit("Error: The API key must be stored outside Git repositories.")
print(path)
PY
  )
  export ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH
  AUTH_ARGS+=(-authenticationKeyID "$ASC_KEY_ID"
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
    -authenticationKeyPath "$ASC_KEY_PATH")
fi

# xcodebuild echoes its arguments. Redact identifiers and the external key path
# before any command output is displayed or saved. Never read the key contents.
redact_output() {
  python3 -u -c '
import os, sys
values = {os.environ.get(name, "") for name in ("ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_PATH", "BULLE_APPLE_TEAM_ID")}
path = os.environ.get("ASC_KEY_PATH", "")
if path:
    values.add(os.path.basename(path))
values.discard("")
values = sorted(values, key=len, reverse=True)
for line in sys.stdin:
    for value in values:
        line = line.replace(value, "[REDACTED]")
    sys.stdout.write(line)
'
}

run_xcodebuild() {
  local log_file=$1
  shift
  xcodebuild "$@" 2>&1 | redact_output | tee "$log_file"
}

# The declared capabilities must survive signing and re-signing.
verify_entitlements() {
  local app=$1 signed
  signed=$(codesign -d --entitlements :- "$app" 2>/dev/null) || die 'The application signature has no readable entitlements.'
  python3 - "$MOBILE_ROOT/native/ios/App.entitlements" "$signed" <<'PY'
import plistlib
import sys
with open(sys.argv[1], "rb") as stream:
    declared = plistlib.load(stream)
signed = plistlib.loads(sys.argv[2].encode())
missing = [key for key, value in declared.items() if signed.get(key) != value]
if missing:
    raise SystemExit("Error: The signature is missing declared entitlements: " + ", ".join(missing))
PY
}

verify_archive() {
  [[ -d "$ARCHIVE" ]] || die 'Expected archive is missing; build it first.'
  local applications=("$ARCHIVE"/Products/Applications/*.app)
  [[ ${#applications[@]} -eq 1 && -d "${applications[0]}" ]] ||
    die 'The archive must contain exactly one iOS application.'
  ARCHIVED_APP=${applications[0]}
  python3 - "$ARCHIVED_APP/Info.plist" "$VERSION" "$BUILD_NUMBER" "$BUNDLE_ID" <<'PY'
import plistlib
import sys
with open(sys.argv[1], "rb") as stream:
    info = plistlib.load(stream)
for key, expected in zip(
    ("CFBundleShortVersionString", "CFBundleVersion", "CFBundleIdentifier"),
    sys.argv[2:],
):
    if info.get(key) != expected:
        raise SystemExit(f"Error: Archived {key} does not match the requested release.")
if "iPhoneOS" not in info.get("CFBundleSupportedPlatforms", []):
    raise SystemExit("Error: This is not an iPhone/iPad device archive.")
PY
  if [[ "$MODE" != '--unsigned' ]]; then
    codesign --verify --deep --strict "$ARCHIVED_APP"
    verify_entitlements "$ARCHIVED_APP"
  fi
}

write_archive_record() {
  python3 - "$ARCHIVED_APP/Info.plist" "$BUILD_DIR/archive-info.json" "$MODE" "$XCODE_VERSION" "$IOS_SDK_VERSION" <<'PY'
from datetime import datetime, timezone
import json
import plistlib
import subprocess
import sys
with open(sys.argv[1], "rb") as stream:
    info = plistlib.load(stream)
record = {
    "created_at": datetime.now(timezone.utc).isoformat(),
    "bundle_id": info["CFBundleIdentifier"],
    "version": info["CFBundleShortVersionString"],
    "build_number": info["CFBundleVersion"],
    "platform": "iPhoneOS",
    "archive_validation": "unsigned-compilation-only" if sys.argv[3] == "--unsigned" else "ad-hoc-signature-and-entitlements-verified; team verified on the exported IPA",
    "xcode_version": sys.argv[4],
    "ios_sdk_version": sys.argv[5],
    "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
    "source_tree_dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], text=True)),
    "encryption_declaration": info.get("ITSAppUsesNonExemptEncryption", "not-set"),
}
with open(sys.argv[2], "w") as stream:
    json.dump(record, stream, indent=2)
    stream.write("\n")
PY
}

if [[ "$MODE" == '--export' || "$MODE" == '--archive-only' || "$MODE" == '--unsigned' ]]; then
  [[ ! -e "$ARCHIVE" ]] || die 'This archive already exists. Use --export-only/--upload, or choose a new build number or output directory.'
  for tool in node pnpm; do
    command -v "$tool" >/dev/null 2>&1 || die "Required tool is missing: $tool"
  done
  node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || die 'Node.js 22 or newer is required.'
  [[ "$(pnpm --version)" == '9.15.0' ]] || die 'Use the repository-pinned pnpm 9.15.0.'
  [[ -f "$MOBILE_ROOT/node_modules/@capacitor/cli/bin/capacitor" ]] ||
    die 'Install dependencies first: pnpm install --frozen-lockfile'
  mkdir -p "$BUILD_DIR"
  pnpm --filter @bullebrowser/mobile build
  pnpm --filter @bullebrowser/mobile native:init ios
  [[ -d "$PROJECT" && -f "$SOURCE_INFO" ]] || die 'Native project generation did not produce the expected Xcode files.'

  # The generated template has a static Info.plist. Set its actual values as
  # well as Xcode settings; build-setting overrides alone are insufficient.
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$SOURCE_INFO"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$SOURCE_INFO"
  # The app only uses the operating system's HTTPS (URLSession and WebKit), which is
  # exempt; declaring it avoids the export-compliance question on every upload.
  /usr/libexec/PlistBuddy -c "Print :ITSAppUsesNonExemptEncryption" "$SOURCE_INFO" >/dev/null 2>&1 ||
    /usr/libexec/PlistBuddy -c "Add :ITSAppUsesNonExemptEncryption bool false" "$SOURCE_INFO"
  plutil -lint "$SOURCE_INFO"

  # Compiled unsigned, then signed ad hoc below with App.entitlements: no Apple
  # Development certificate is needed. Automatic development signing created a
  # new certificate on every fresh CI runner until the account hit Apple's
  # limit. The App Store export re-signs with the team's distribution
  # certificate and profile, and the exported IPA is verified.
  SIGNING_ARGS=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM=)
  run_xcodebuild "$BUILD_DIR/archive.log" \
    -project "$PROJECT" -scheme App -configuration Release \
    -sdk iphoneos -destination 'generic/platform=iOS' \
    -archivePath "$ARCHIVE" -derivedDataPath "$BUILD_DIR/DerivedData" \
    "MARKETING_VERSION=$VERSION" "CURRENT_PROJECT_VERSION=$BUILD_NUMBER" \
    "${SIGNING_ARGS[@]}" archive
  if [[ "$MODE" != '--unsigned' ]]; then
    applications=("$ARCHIVE"/Products/Applications/*.app)
    [[ ${#applications[@]} -eq 1 && -d "${applications[0]}" ]] || die 'The archive must contain exactly one iOS application.'
    # Inner code first, then the app with its declared entitlements.
    while IFS= read -r -d '' nested; do codesign --force --sign - --timestamp=none "$nested"; done \
      < <(find "${applications[0]}" -mindepth 1 \( -name '*.framework' -o -name '*.dylib' -o -name '*.appex' \) -print0)
    codesign --force --sign - --timestamp=none --entitlements "$MOBILE_ROOT/native/ios/App.entitlements" "${applications[0]}"
  fi
  verify_archive
  write_archive_record
  printf 'Verified archive: %s\n' "$ARCHIVE"
  if [[ "$MODE" == '--archive-only' || "$MODE" == '--unsigned' ]]; then
    [[ "$MODE" != '--unsigned' ]] || printf 'Unsigned compilation artifact only; it cannot be submitted to the App Store.\n'
    exit 0
  fi
else
  verify_archive
fi

python3 - "$EXPORT_OPTIONS" <<'PY'
import plistlib
import sys
with open(sys.argv[1], "rb") as stream:
    options = plistlib.load(stream)
expected = {"method": "app-store-connect", "destination": "export", "signingStyle": "automatic", "manageAppVersionAndBuildNumber": False}
if any(options.get(key) != value for key, value in expected.items()):
    raise SystemExit("Error: Review the App Store export settings before continuing.")
if "teamID" in options:
    raise SystemExit("Error: Keep the signing team identifier outside the checked-in export options.")
PY

export_options() {
  python3 - "$EXPORT_OPTIONS" "$BUILD_DIR/ExportOptions-$1.plist" "$1" <<'PY'
import os
import plistlib
import sys
with open(sys.argv[1], "rb") as stream:
    options = plistlib.load(stream)
options["destination"] = sys.argv[3]
options["teamID"] = os.environ["BULLE_APPLE_TEAM_ID"]
with open(sys.argv[2], "wb") as stream:
    plistlib.dump(options, stream)
PY
  printf '%s\n' "$BUILD_DIR/ExportOptions-$1.plist"
}

# Exports an IPA and verifies its release identity, team, App Store
# distribution signature and entitlements. Every upload passes this first.
export_and_verify() {
  local destination_dir=$1 log_file=$2 options
  [[ ! -e "$destination_dir" ]] || die 'The local export directory already exists; preserve or remove it before exporting again.'
  options=$(export_options export)
  run_xcodebuild "$log_file" -exportArchive -archivePath "$ARCHIVE" \
    -exportOptionsPlist "$options" -exportPath "$destination_dir" "${AUTH_ARGS[@]}"
  python3 - "$destination_dir" "$VERSION" "$BUILD_NUMBER" "$BUNDLE_ID" <<'PY'
from pathlib import Path
import plistlib
import sys
import zipfile
files = list(Path(sys.argv[1]).glob("*.ipa"))
if len(files) != 1:
    raise SystemExit("Error: Expected one locally exported IPA.")
with zipfile.ZipFile(files[0]) as archive:
    plists = [name for name in archive.namelist() if len(Path(name).parts) == 3 and name.startswith("Payload/") and name.endswith(".app/Info.plist")]
    if len(plists) != 1:
        raise SystemExit("Error: The IPA does not contain one application Info.plist.")
    info = plistlib.loads(archive.read(plists[0]))
for key, expected in zip(("CFBundleShortVersionString", "CFBundleVersion", "CFBundleIdentifier"), sys.argv[2:]):
    if info.get(key) != expected:
        raise SystemExit(f"Error: Exported {key} does not match the requested release.")
PY
  # The archive is signed ad hoc, so the exported IPA must carry the team's signature.
  local check="$BUILD_DIR/ipa-check" exported_team
  rm -rf -- "$check" && mkdir -p "$check"
  (cd "$check" && unzip -q "$(ls "$destination_dir"/*.ipa)")
  local exported_app=("$check"/Payload/*.app)
  codesign --verify --deep --strict "${exported_app[0]}"
  exported_team=$(codesign -d --verbose=4 "${exported_app[0]}" 2>&1 | awk -F= '/^TeamIdentifier=/ { print $2 }')
  [[ "$exported_team" == "$TEAM_ID" ]] || die 'The exported IPA is signed by a different team or is unsigned.'
  codesign -d --verbose=2 "${exported_app[0]}" 2>&1 | grep -q '^Authority=Apple Distribution' || die 'The exported IPA is not signed for App Store distribution.'
  verify_entitlements "${exported_app[0]}"
  rm -rf -- "$check"
  printf 'Verified local IPA: %s\n' "$(ls "$destination_dir"/*.ipa)"
}

if [[ "$MODE" == '--upload' ]]; then
  STAMP=$(date -u +%Y%m%dT%H%M%SZ)
  # The same archive, signing settings and team as the upload that follows.
  export_and_verify "$BUILD_DIR/preupload-$STAMP" "$BUILD_DIR/preupload-export.log"
  UPLOAD_DIR="$BUILD_DIR/upload-$STAMP"
  run_xcodebuild "$BUILD_DIR/upload.log" -exportArchive -archivePath "$ARCHIVE" \
    -exportOptionsPlist "$(export_options upload)" -exportPath "$UPLOAD_DIR" "${AUTH_ARGS[@]}"
  printf 'Upload command completed. Verify build %s (%s) has finished processing in App Store Connect before selecting it for App Review.\n' "$VERSION" "$BUILD_NUMBER"
else
  export_and_verify "$EXPORT_DIR" "$BUILD_DIR/export.log"
  printf 'Local export complete. Upload only when ready by rerunning this script with the same build number and --upload.\n'
fi
