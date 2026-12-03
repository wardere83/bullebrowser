#!/usr/bin/env python3
"""Validate genuine exported XCTest screenshots and retain provenance."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys

out = Path(os.environ['CAPTURE_OUT'])
simulator = json.loads((out / 'simulator.json').read_text())
expected = tuple(simulator['expected_portrait_pixels'])
export = out / 'attachments'
images = out / 'screenshots'
images.mkdir(exist_ok=True)

# Xcode versions vary in manifest field names. Keep the entire original export
# and map only screenshot attachments whose actual XCTest name is ours.
named = {}
for manifest in export.rglob('*.json'):
    data = json.loads(manifest.read_text())
    def walk(value):
        if isinstance(value, dict):
            strings = [v for v in value.values() if isinstance(v, str)]
            names = [s for s in strings if 'BulleBrowser_' in s]
            files = [s for s in strings if s.lower().endswith('.png')]
            for filename in files:
                for name in names:
                    named[Path(filename).name] = name
            for child in value.values(): walk(child)
        elif isinstance(value, list):
            for child in value: walk(child)
    walk(data)

files = []
for path in sorted(export.rglob('*.png')):
    name = named.get(path.name, path.stem)
    if 'BulleBrowser_' not in name:
        continue
    # Apple's exporter may append descriptive suffixes after the attachment name.
    match = re.search(r'BulleBrowser_[A-Za-z0-9_-]+', name)
    if not match:
        continue
    name = match.group(0).removesuffix('_png')
    raw = path.read_bytes()
    if raw[:8] != b'\x89PNG\r\n\x1a\n':
        raise SystemExit(f'Not a PNG: {path}')
    size = struct.unpack('>II', raw[16:24])
    if size != expected:
        raise SystemExit(f'Unexpected screenshot dimensions {size}; expected {expected}: {path}')
    destination = images / f'{name}.png'
    if destination.exists():
        raise SystemExit(f'Duplicate screenshot name: {name}')
    shutil.copyfile(path, destination)
    files.append({'file': str(destination.relative_to(out)), 'width': size[0],
                  'height': size[1], 'bytes': len(raw),
                  'sha256': hashlib.sha256(raw).hexdigest(),
                  'capture': 'XCUIScreen.main.screenshot() in actual iOS Simulator app',
                  'original_attachment': str(path.relative_to(out))})

if len(files) < 3:
    raise SystemExit(f'Only {len(files)} named native screenshots exported; expected at least 3. Inspect attachments/manifest.json and test log. No substitute images generated.')

def command(*args):
    return subprocess.check_output(args, text=True).strip()

manifest = {
    'source_commit': command('git', 'rev-parse', 'HEAD'),
    'source_ref': os.environ.get('GITHUB_REF'),
    'run_url': f'https://github.com/{os.environ.get("GITHUB_REPOSITORY")}/actions/runs/{os.environ.get("GITHUB_RUN_ID")}',
    'xcode': command('xcodebuild', '-version'),
    'host_os': command('sw_vers'),
    'simulator': simulator,
    'application_bundle_id': 'com.bullebrowser.mobile',
    'configuration': 'Debug; Simulator; signing disabled',
    'application_source': 'Built from the exact source_commit recorded above; the capture harness adds only an isolated UI-test target to the generated Xcode project.',
    'capture_only_application_substitutions': False,
    'release_status': 'Capture branch build; not evidence of a signed or published release.',
    'functional_fix_in_capture_branch': 'Native iOS SceneDelegate instantiates BrowserViewController so the real MobileAgent plugin registers at launch.',
    'native_bridge_mocked': False,
    'model_answers_fabricated': False,
    'known_issues': ['Existing repository native app icon is solid black; no icon changes were made by capture.',
                     'Simulator capture does not establish signed physical-device QA or App Store approval.',
                     'Raw video includes test startup/navigation and must be trimmed before App Store upload.'],
    'screenshots': files,
}
(out / 'provenance.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(f'Validated {len(files)} genuine {expected[0]}×{expected[1]} simulator screenshots.')
