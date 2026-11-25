"""Explicit normalized readback contract; raw EDA netlist parsing is not claimed."""


def compare_nets(expected, observed, explicit_nc=()):
    """net -> list of (ref, physical pin number); requires complete actual loaded-page data."""
    def normalize(nets):
        assignments = {}
        for net, pins in nets.items():
            if not net:
                raise ValueError('Unnamed nets must be resolved before verification')
            for pin in pins:
                key = tuple(pin)
                if len(key) != 2 or not all(isinstance(v, str) and v for v in key) or key in assignments:
                    raise ValueError('Invalid or multiply assigned physical pin')
                assignments[key] = net
        return assignments
    wanted, actual = normalize(expected), normalize(observed)
    errors = []
    for pin, net in wanted.items():
        if actual.get(pin) != net:
            errors.append({'pin': pin, 'expected': net, 'actual': actual.get(pin), 'kind': 'missing-or-wrong-net'})
    for pin, net in actual.items():
        if pin not in wanted:
            errors.append({'pin': pin, 'actual': net, 'kind': 'unexpected-connected-pin'})
    for pin in explicit_nc:
        if tuple(pin) in actual:
            errors.append({'pin': pin, 'kind': 'nc-connected'})
    return {'passed': not errors, 'errors': errors, 'coverage': 'Supplied normalized graph only; caller must prove readback completeness'}


STAGES = ['requirements', 'specification', 'electrical', 'schematic', 'schematic_readback',
          'schematic_checks', 'pcb', 'pcb_readback', 'drc', 'save_reload', 'report']


class Workflow:
    """Evidence recorder; cannot establish the authenticity of caller-supplied observations."""
    def __init__(self):
        self.evidence = []

    def advance(self, stage, evidence):
        if len(self.evidence) >= len(STAGES) or STAGES[len(self.evidence)] != stage:
            raise ValueError('Workflow prerequisite stage missing')
        if not isinstance(evidence, dict) or not evidence.get('artifact') or evidence.get('verified') is not True:
            raise ValueError('Verified evidence artifact is required; tool-call success is insufficient')
        if stage in ('electrical', 'schematic_checks', 'drc') and evidence.get('passed') is not True:
            raise ValueError('Checks must pass before advancing')
        if stage == 'save_reload' and not all(evidence.get(k) is True for k in ['saved', 'reloaded', 'readbackMatched']):
            raise ValueError('Save, reload and matching fresh readback are all required')
        self.evidence.append({'stage': stage, **evidence})
