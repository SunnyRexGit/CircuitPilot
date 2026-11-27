import argparse
import json
import sys
from .design import plan_led
from .led_audit import plan_led_audit
from .boost import plan_boost
from .intent import plan_description
from .pcb_route import plan_pcb_routes
from .pcb_qa import verify_pcb

parser = argparse.ArgumentParser(description='CircuitPilot deterministic planning, JSON input on stdin')
parser.add_argument('command', choices=['led', 'led-audit', 'boost', 'describe','pcb-route','pcb-check','pcb-check-general'])
args = parser.parse_args()
try:
    raw = sys.stdin.read(262145)
    if len(raw) > 262144:
        raise ValueError('Input exceeds 256 KiB')
    data = json.loads(raw, parse_constant=lambda x: (_ for _ in ()).throw(ValueError(f'Invalid number: {x}')))
    if not isinstance(data, dict):
        raise ValueError('Input must be a JSON object')
    result = {'led': plan_led, 'led-audit': plan_led_audit, 'boost': plan_boost, 'describe':plan_description,
              'pcb-route':plan_pcb_routes,'pcb-check':lambda d:verify_pcb(d['pcb'],d['expectedNets'],d['constraints']),
              'pcb-check-general':lambda d:verify_pcb(d['pcb'],d['expectedNets'],d['constraints'],allow_vias=True,minimum_width=True)}[args.command](data)
    print(json.dumps(result, ensure_ascii=True, allow_nan=False, indent=2))
except (ValueError, TypeError, KeyError) as error:
    print(json.dumps({'code': 'INVALID_DESIGN_INPUT', 'message': str(error)}), file=sys.stderr)
    sys.exit(2)
