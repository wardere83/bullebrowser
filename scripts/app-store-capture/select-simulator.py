#!/usr/bin/env python3
"""Choose actual installed iOS 26+ runtime/device types and create a fresh simulator."""
import json
import os
import re
import subprocess
import sys

kind = sys.argv[1]
if kind not in {'iphone', 'ipad'}:
    raise SystemExit('Expected iphone or ipad.')

def run(*args):
    return subprocess.check_output(args, text=True).strip()

runtime_data = json.loads(run('xcrun', 'simctl', 'list', 'runtimes', '--json'))
runtimes = [r for r in runtime_data['runtimes']
            if r.get('isAvailable') and '.iOS-' in r['identifier']
            and int(r['version'].split('.')[0]) >= 26]
if not runtimes:
    raise SystemExit('No installed iOS 26+ Simulator runtime; refusing a substitute capture.')
runtime = max(runtimes, key=lambda r: tuple(map(int, r['version'].split('.'))))
device_data = json.loads(run('xcrun', 'simctl', 'list', 'devicetypes', '--json'))['devicetypes']
preferred = (['iPhone 16 Pro'] if kind == 'iphone'
             else ['iPad Pro 13-inch (M4)', 'iPad Pro 13-inch (M5)'])
device = next((d for wanted in preferred for d in device_data if d['name'] == wanted), None)
if not device:
    raise SystemExit(f'No exact capture device found; expected one of: {preferred}')
expected = [1206, 2622] if kind == 'iphone' else [2064, 2752]
name = f'BulleBrowser-Capture-{kind}-{os.environ.get("GITHUB_RUN_ID", "local")}'
udid = run('xcrun', 'simctl', 'create', name, device['identifier'], runtime['identifier'])
record = {'udid': udid, 'device_name': device['name'], 'device_type': device['identifier'],
          'runtime': runtime, 'expected_portrait_pixels': expected, 'kind': kind}
path = os.path.join(os.environ['CAPTURE_OUT'], 'simulator.json')
with open(path, 'w') as f:
    json.dump(record, f, indent=2)
with open(os.environ['GITHUB_ENV'], 'a') as f:
    f.write(f'SIMULATOR_UDID={udid}\n')
print(f'Created {device["name"]} with iOS {runtime["version"]}; expected {expected[0]}×{expected[1]}.')
