"""Reproducible supervisory-loop simulation; NOT a switching/thermal model."""
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'engine'))
from circuitpilot.boost_control import BoostController

outdir = ROOT / 'deliverables/boost-course-draft/simulation'
outdir.mkdir(parents=True, exist_ok=True)
results = []
for vin in (4.75, 5.0, 5.25):
    for resistance in (48.0, 24.0, 18.0):
        c = BoostController()
        voltage = vin - 0.5
        connected = False
        rows = []
        for tick in range(5000):
            current = voltage / resistance if connected else 0.0
            u = c.step(voltage, current, vin, 0.001,
                       efuse_fault=not connected)
            connected = not u.output_disconnect
            # Assumed stable first-order envelope. This intentionally excludes
            # inductor state, RHP zero, PWM ripple, ESR, delay and real losses.
            equilibrium = vin / (1.0 - u.duty) - 0.5
            voltage += (equilibrium - voltage) * 0.001 / 0.020
            rows.append((tick / 1000, voltage, current, u.duty, u.mode, connected, u.fault))
        name = f'vin{vin:g}_r{resistance:g}'
        with (outdir / (name + '.csv')).open('w', newline='', encoding='utf-8') as f:
            w = csv.writer(f)
            w.writerow(('time_s', 'voltage_V', 'current_A', 'duty', 'mode', 'output_connected', 'fault'))
            w.writerows(rows)
        tail = rows[-500:]
        v = sum(x[1] for x in tail) / len(tail)
        i = sum(x[2] for x in tail) / len(tail)
        passed = all(x[6] is None and x[5] for x in tail) and (
            abs(v - 12) <= 0.6 if resistance >= 24 else abs(i - 0.5) <= 0.025)
        results.append(dict(input_V=vin, load_ohm=resistance, voltage_V=v,
                            current_A=i, mode=rows[-1][4], passed=passed,
                            fault=rows[-1][6], csv=name + '.csv'))
(outdir / 'results.json').write_text(json.dumps(dict(
    scope='Behavioral first-order envelope, host reference controller only; not MCU execution or electrical stability proof',
    assumptions=dict(time_constant_s=0.020, diode_drop_V=0.5, sample_period_s=0.001),
    results=results), indent=2), encoding='utf-8')
print(json.dumps(results, indent=2))
