from dataclasses import dataclass, asdict
from typing import Any, Literal
from .electrical import led_resistor


@dataclass(frozen=True)
class Parameter:
    value: Any
    unit: str
    origin: Literal['explicit', 'derived', 'unresolved']
    basis: str

    def __post_init__(self):
        if self.origin not in ('explicit', 'derived', 'unresolved') or not self.basis:
            raise ValueError('Parameter requires valid origin and evidence basis')
        if self.origin == 'unresolved' and self.value is not None:
            raise ValueError('Unresolved parameter cannot claim a value')


@dataclass
class DesignSpec:
    name: str
    goal: str
    parameters: dict[str, Parameter]
    modules: list[dict]
    components: list[dict]
    power_nets: list[dict]
    connections: list[dict]
    pcb: dict
    constraints: list[dict]
    unresolved: list[str]
    schema_version: str = '1.0'

    def validate(self):
        if self.schema_version != '1.0' or not self.name or not self.goal:
            raise ValueError('Name, goal and supported schema version are required')
        module_ids = [m['id'] for m in self.modules]
        if len(module_ids) != len(set(module_ids)) or any(not isinstance(m, str) or not m for m in module_ids):
            raise ValueError('Modules require unique nonempty IDs')
        if self.pcb.get('units') != 'mm':
            raise ValueError('DesignSpec PCB dimensions use mm')
        layers = self.pcb.get('layers')
        if layers is not None and (isinstance(layers, bool) or not isinstance(layers, int) or layers < 1):
            raise ValueError('PCB layers must be a positive integer or unresolved')
        refs = [c['ref'] for c in self.components]
        if len(refs) != len(set(refs)) or any(not isinstance(ref,str) or not ref for ref in refs):
            raise ValueError('Reference designators must be nonempty and unique')
        refset = set(refs)
        physical = {}
        for component in self.components:
            if component['module'] not in {m['id'] for m in self.modules}:
                raise ValueError('Unknown functional module')
            identity = component.get('identity')
            if identity and not all(identity.get(k) for k in ('libraryUuid', 'uuid', 'datasheet')):
                raise ValueError('Resolved identity needs library UUID, device UUID and datasheet citation')
            if 'physicalPins' in component:
                pins = component['physicalPins']
                if not isinstance(pins,list) or not pins or any(not isinstance(p,str) or not p for p in pins) or len(pins)!=len(set(pins)):
                    raise ValueError('Physical pin inventory must be a nonempty list of unique strings')
                physical[component['ref']] = set(pins)
        assigned = set()
        net_names = set()
        for net in self.connections:
            if not net['net'] or net['net'] in net_names or len(net['pins']) < 2:
                raise ValueError('Net needs name and at least two pins')
            net_names.add(net['net'])
            for endpoint in net['pins']:
                if endpoint['ref'] not in refset:
                    raise ValueError('Unknown component in connection')
                key = (endpoint['ref'], endpoint['pin'])
                if not all(isinstance(value, str) and value for value in key):
                    raise ValueError('Connection endpoints require nonempty reference and pin strings')
                if key in assigned:
                    raise ValueError('Pin assigned more than once')
                if endpoint['ref'] in physical and endpoint['pin'] not in physical[endpoint['ref']]:
                    raise ValueError('Connection references a pin absent from the physical pin inventory')
                assigned.add(key)
        return self

    def as_dict(self):
        self.validate()
        return asdict(self)


def plan_led(inputs):
    required = ['supplyMinV', 'supplyMaxV', 'ledVfMinV', 'ledVfMaxV', 'targetMaxCurrentA']
    allowed = set(required + ['resistorTolerance', 'resistorRatedPowerW', 'maxPowerFraction'])
    if set(inputs) - allowed or not all(k in inputs for k in required):
        raise ValueError('Missing required or unknown LED planning parameters')
    defaults = {'resistorTolerance': 0.05, 'resistorRatedPowerW': 0.125, 'maxPowerFraction': 0.5}
    values = {**defaults, **inputs}
    calc = led_resistor(values['supplyMinV'], values['supplyMaxV'], values['ledVfMinV'], values['ledVfMaxV'],
                        values['targetMaxCurrentA'], values['resistorTolerance'], values['resistorRatedPowerW'], values['maxPowerFraction'])
    params = {k: Parameter(v, 'V' if k.endswith('V') else 'A' if k.endswith('A') else 'W' if k.endswith('W') else 'ratio',
                          'explicit' if k in inputs else 'derived',
                          'caller supplied; datasheet verification pending' if k in inputs else 'planner configurable default') for k, v in values.items()}
    params['resistance'] = Parameter(calc['selectedResistanceOhm'], 'ohm', 'derived', calc['equations'][0])
    params['boardSize'] = Parameter(None, 'mm', 'unresolved', 'No board dimensions provided')
    components = [
        {'ref': 'J1', 'role': 'power_connector', 'module': 'power', 'identity': None},
        {'ref': 'R1', 'role': 'series_resistor', 'module': 'indicator', 'identity': None, 'valueOhm': calc['selectedResistanceOhm']},
        {'ref': 'D1', 'role': 'LED', 'module': 'indicator', 'identity': None},
    ]
    spec = DesignSpec('LED indicator', 'DC supply -> connector -> series resistor -> LED -> return', params,
        [{'id': 'power'}, {'id': 'indicator'}], components,
        [{'name': 'VCC', 'minV': values['supplyMinV'], 'maxV': values['supplyMaxV']}, {'name': 'GND', 'minV': 0, 'maxV': 0}],
        [{'net': 'VCC', 'pins': [{'ref': 'J1', 'pin': 'positive'}, {'ref': 'R1', 'pin': 'input'}]},
         {'net': 'LED_A', 'pins': [{'ref': 'R1', 'pin': 'output'}, {'ref': 'D1', 'pin': 'anode'}]},
         {'net': 'GND', 'pins': [{'ref': 'D1', 'pin': 'cathode'}, {'ref': 'J1', 'pin': 'negative'}]}],
        {'units': 'mm', 'layers': None, 'outline': None},
        [{'kind': 'max_current', 'valueA': values['targetMaxCurrentA']}, {'kind': 'resistor_power', 'fraction': values['maxPowerFraction']}],
        ['Resolve all real library identities and datasheets', 'Map logical pin roles to real physical pin numbers',
         'Confirm current/temperature Vf range and LED rating', 'Confirm board outline, layer count and manufacturing rules'])
    return {'status': 'planned-unverified', 'readyForEda': False, 'designSpec': spec.as_dict(), 'calculations': calc}
