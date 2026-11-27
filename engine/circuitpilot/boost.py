"""Conservative, offline first-pass design for the course Boost CC/CV supply.

All values are SI. Results are sizing estimates, never EDA or bench evidence.
"""

from .design import DesignSpec, Parameter
from .electrical import number, fraction, ordered


REQUIRED = {
    'inputMinV', 'inputMaxV', 'outputV', 'currentLimitA', 'switchingHz',
    'efficiencyAssumption', 'diodeDropAssumptionV', 'inductorRippleRatio',
    'voltageRippleFraction', 'outputDisconnect',
}


def plan_boost(inputs):
    if not isinstance(inputs, dict) or set(inputs) != REQUIRED:
        raise ValueError(f'Boost input keys must be exactly {sorted(REQUIRED)}')
    for key in REQUIRED - {'outputDisconnect'}:
        number(key, inputs[key])
    if not isinstance(inputs['outputDisconnect'], bool):
        raise ValueError('outputDisconnect must be a boolean')
    ordered('input', inputs['inputMinV'], inputs['inputMaxV'])
    if inputs['outputV'] <= inputs['inputMaxV']:
        raise ValueError('Boost output must exceed the maximum input voltage')
    fraction('efficiencyAssumption', inputs['efficiencyAssumption'])
    fraction('inductorRippleRatio', inputs['inductorRippleRatio'])
    fraction('voltageRippleFraction', inputs['voltageRippleFraction'])

    vin = inputs['inputMinV']
    vo = inputs['outputV']
    io = inputs['currentLimitA']
    f = inputs['switchingHz']
    vd = inputs['diodeDropAssumptionV']
    eta = inputs['efficiencyAssumption']
    pout = vo * io
    input_current = pout / (eta * vin)
    duty_max = 1 - vin / (vo + vd)
    duty_min = 1 - inputs['inputMaxV'] / (vo + vd)
    ripple_target = input_current * inputs['inductorRippleRatio']
    inductance_min = vin * duty_max / (f * ripple_target)
    ripple_at_68u = vin * duty_max / (f * 68e-6)
    peak_at_68u = input_current + ripple_at_68u / 2
    capacitance_min = io * duty_max / (f * vo * inputs['voltageRippleFraction'])
    # This is a topology limit, not a controller tuning choice: VIN -> L -> diode -> OUT.
    isolation_specified = inputs['outputDisconnect']

    params = {
        k: Parameter(v, 'bool' if k == 'outputDisconnect' else
                     'Hz' if k == 'switchingHz' else
                     'A' if k == 'currentLimitA' else
                     'ratio' if k in {'efficiencyAssumption', 'inductorRippleRatio', 'voltageRippleFraction'} else 'V',
                     'explicit', 'Course target or explicit design assumption in input JSON')
        for k, v in inputs.items()
    }
    for key, value, unit, basis in [
        ('ratedPower', pout, 'W', 'Vout * Iout'),
        ('inputCurrentWorst', input_current, 'A', 'Pout / (eta * Vin_min); excludes MCU and transient losses'),
        ('dutyWorst', duty_max, 'ratio', '1 - Vin_min/(Vout + assumed diode drop)'),
        ('inductanceMinimum', inductance_min, 'H', 'Vin_min * Dmax/(f * target ripple current)'),
        ('inductorPeakAt68uH', peak_at_68u, 'A', 'Iin + Vin_min * Dmax/(2 * f * 68uH)'),
        ('outputCapacitanceEffectiveMinimum', capacitance_min, 'F', 'Iout * Dmax/(f * Vout * ripple fraction); ideal capacitive ripple only'),
    ]:
        params[key] = Parameter(value, unit, 'derived', basis)

    modules = [{'id': x} for x in ['input', 'boost_power', 'gate_drive', 'output_sense', 'mcu', 'protection', 'debug']]
    roles = [
        ('J1', 'input_connector', 'input'), ('F1', 'input_fuse', 'input'),
        ('CIN1', 'input_bulk_capacitor', 'input'), ('L1', 'boost_inductor', 'boost_power'),
        ('Q1', 'switch_mosfet', 'boost_power'), ('D1', 'boost_diode', 'boost_power'),
        ('COUT1', 'output_capacitor', 'boost_power'), ('U1', 'gate_driver', 'gate_drive'),
        ('U2', 'stm32_mcu', 'mcu'), ('RVT', 'voltage_divider_top', 'output_sense'),
        ('RVB', 'voltage_divider_bottom', 'output_sense'),
        ('RCS', 'output_current_shunt', 'output_sense'),
        ('U3', 'current_sense_amplifier', 'output_sense'),
        ('Q2', 'output_disconnect_switch', 'protection'),
        ('J2', 'output_connector', 'protection'), ('J3', 'swd_debug', 'debug'),
    ]
    components = [{'ref': ref, 'role': role, 'module': module, 'identity': None} for ref, role, module in roles]
    # These are functional net intentions. Physical pin numbers depend on real library parts.
    nets = [
        ('VIN', [('J1', '+'), ('F1', 'in')]),
        ('VIN_FUSED', [('F1', 'out'), ('CIN1', '+'), ('L1', 'in')]),
        ('SW', [('L1', 'out'), ('Q1', 'drain'), ('D1', 'anode')]),
        ('BOOST_OUT', [('D1', 'cathode'), ('COUT1', '+'), ('RVT', 'top'), ('RCS', 'in')]),
        ('SHUNT_OUT', [('RCS', 'out'), ('U3', 'sense_plus'), ('Q2', 'in')]),
        ('SHUNT_IN', [('RCS', 'in_sense'), ('U3', 'sense_minus')]),
        ('V_SENSE', [('RVT', 'bottom'), ('RVB', 'top'), ('U2', 'adc_voltage')]),
        ('I_SENSE', [('U3', 'out'), ('U2', 'adc_current')]),
        ('PWM', [('U2', 'pwm'), ('U1', 'in')]),
        ('GATE', [('U1', 'out'), ('Q1', 'gate')]),
        ('LOAD_PLUS', [('Q2', 'out'), ('J2', '+')]),
        ('GND', [('J1', '-'), ('CIN1', '-'), ('Q1', 'source'), ('COUT1', '-'),
                 ('RVB', 'bottom'), ('J2', '-')]),
    ]
    connections = [{'net': name, 'pins': [{'ref': ref, 'pin': pin} for ref, pin in endpoints]}
                   for name, endpoints in nets]
    spec = DesignSpec(
        '5V to 12V 0.5A MCU Boost CC CV supply',
        'Course design: digitally supervised Boost with voltage/current feedback and safe output isolation',
        params, modules, components,
        [{'name': 'VIN', 'minV': inputs['inputMinV'], 'maxV': inputs['inputMaxV']},
         {'name': 'BOOST_OUT', 'minV': 0, 'maxV': vo}],
        connections, {'units': 'mm', 'layers': 2, 'outline': None},
        [{'kind': 'output_voltage', 'targetV': vo, 'toleranceFraction': .05},
         {'kind': 'current_limit', 'targetA': io, 'toleranceFraction': .05},
         {'kind': 'short_circuit_isolation', 'required': True}],
        ['Resolve all real component library IDs, ratings and datasheets',
         'Map functional endpoints to actual physical pin numbers and complete every ground/power connection',
         'Design input/output switches, analog filtering, hardware current limit and MCU supply',
         'Choose board outline and rules from real footprints; place, route and run native DRC',
         'Implement MCU firmware and prove loop stability, fault response and efficiency on hardware'],
    ).as_dict()
    return {
        'status': 'planned-unverified', 'readyForEda': False,
        'courseSafetyGatePassed': False,
        'checks': {'boostHeadroom': True, 'shortCircuitIsolationSpecified': isolation_specified,
                   'shortCircuitIsolationVerified': False},
        'calculations': {
            'ratedPowerW': pout, 'inputCurrentWorstA': input_current,
            'dutyRange': [duty_min, duty_max],
            'inductorMinimumH': inductance_min,
            'rippleAt68uHA': ripple_at_68u, 'inductorPeakAt68uHA': peak_at_68u,
            'outputCapacitanceEffectiveMinimumF': capacitance_min,
        },
        'designSpec': spec,
        'limitations': [
            'Efficiency and diode drop are assumptions, not measurements or part ratings.',
            'Capacitance estimate ignores ESR, ESL, DC bias and transient response.',
            'A Boost diode path remains conductive with PWM off; short circuit requires independently rated output isolation and fault handling.',
            'No physical pin map, schematic, PCB, firmware, simulation or bench test is claimed.',
        ],
    }
