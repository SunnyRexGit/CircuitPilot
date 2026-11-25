import argparse
import json
import sys
from .design import plan_led
from .led_audit import plan_led_audit

parser = argparse.ArgumentParser(description='CircuitPilot deterministic planning, JSON input on stdin')
parser.add_argument('command', choices=['led', 'led-audit'])
args = parser.parse_args()
try:
    raw = sys.stdin.read(262145)
    if len(raw) > 262144:
        raise ValueError('Input exceeds 256 KiB')
    data = json.loads(raw, parse_constant=lambda x: (_ for _ in ()).throw(ValueError(f'Invalid number: {x}')))
    if not isinstance(data, dict):
        raise ValueError('Input must be a JSON object')
    result = plan_led(data) if args.command == 'led' else plan_led_audit(data)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False, indent=2))
except (ValueError, TypeError, KeyError) as error:
    print(json.dumps({'code': 'INVALID_DESIGN_INPUT', 'message': str(error)}), file=sys.stderr)
    sys.exit(2)
