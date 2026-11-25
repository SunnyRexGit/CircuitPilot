"""SI units throughout. These checks cover only the explicit supplied conditions."""
import math


def number(name, value, minimum=0, inclusive=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    if value < minimum or (not inclusive and value == minimum):
        raise ValueError(f"{name} must be {'>=' if inclusive else '>'} {minimum}")
    return float(value)


def fraction(name, value, allow_zero=False):
    value = number(name, value, inclusive=allow_zero)
    if value >= 1:
        raise ValueError(f"{name} must be < 1")
    return value


def ordered(name, low, high):
    if low > high:
        raise ValueError(f"{name}: min exceeds max")


def led_resistor(supply_min_v, supply_max_v, vf_min_v, vf_max_v,
                 max_current_a, tolerance=0.05, rated_power_w=0.125, max_power_fraction=0.5):
    values = locals().copy()
    for key in ['supply_min_v', 'supply_max_v', 'vf_min_v', 'vf_max_v', 'max_current_a', 'rated_power_w']:
        number(key, values[key])
    fraction('tolerance', tolerance, True)
    number('max_power_fraction', max_power_fraction)
    if max_power_fraction > 1:
        raise ValueError('max_power_fraction must be <= 1')
    ordered('supply', supply_min_v, supply_max_v)
    ordered('LED Vf', vf_min_v, vf_max_v)
    if supply_min_v <= vf_max_v:
        raise ValueError('Insufficient headroom at minimum supply and maximum Vf')
    required = (supply_max_v - vf_min_v) / (max_current_a * (1 - tolerance))
    # E24 preferred values; choose upward to preserve worst-case maximum current.
    e24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91]
    decade = math.floor(math.log10(required)) - 1
    candidates = [v * 10 ** d for d in range(decade, decade + 3) for v in e24]
    resistance = min(v for v in candidates if v >= required)
    worst_current = (supply_max_v - vf_min_v) / (resistance * (1 - tolerance))
    min_current = (supply_min_v - vf_max_v) / (resistance * (1 + tolerance))
    worst_power = (supply_max_v - vf_min_v) ** 2 / (resistance * (1 - tolerance))
    return {
        'requiredResistanceOhm': required, 'selectedResistanceOhm': resistance,
        'currentMinA': min_current, 'currentMaxA': worst_current,
        'resistorWorstPowerW': worst_power, 'resistorRatedPowerW': rated_power_w,
        'maxPowerFraction': max_power_fraction,
        'passed': worst_current <= max_current_a and worst_power <= rated_power_w * max_power_fraction,
        'equations': ['R >= (Vs_max - Vf_min)/(I_max*(1-tolerance))',
                      'P_max = (Vs_max - Vf_min)^2/(R*(1-tolerance))'],
        'conditions': ['DC series LED and resistor', 'Vf range must cover current and temperature',
                       'Supply range includes tolerance', 'Thermal derating must be supplied separately'],
    }


def regulator(vin_min_v, vin_max_v, vout_v, dropout_max_v, load_max_a,
              quiescent_max_a, vin_abs_max_v, theta_ja_c_per_w, ambient_max_c, junction_max_c):
    for key, value in locals().copy().items():
        if key not in ['ambient_max_c', 'junction_max_c']:
            number(key, value, inclusive=key in ['quiescent_max_a', 'dropout_max_v'])
        elif isinstance(value, bool) or not math.isfinite(value):
            raise ValueError(f'{key} must be finite')
    ordered('input', vin_min_v, vin_max_v)
    if vin_max_v < vout_v:
        raise ValueError('Input range is below output')
    loss = (vin_max_v - vout_v) * load_max_a + vin_max_v * quiescent_max_a
    junction = ambient_max_c + loss * theta_ja_c_per_w
    checks = {'headroom': vin_min_v >= vout_v + dropout_max_v,
              'absoluteMaximum': vin_max_v < vin_abs_max_v,
              'junctionTemperature': junction < junction_max_c}
    return {'passed': all(checks.values()), 'checks': checks, 'lossW': loss, 'junctionC': junction,
            'conditions': 'Linear regulator only; supplied thetaJA must match board copper and airflow. Transients not covered.'}


def gpio_compatibility(voh_min_v, vol_max_v, vih_min_v, vil_max_v,
                       output_max_v, input_abs_max_v, load_current_a, pin_current_max_a):
    for key, value in locals().copy().items():
        number(key, value, inclusive=True)
    checks = {'logicHigh': voh_min_v >= vih_min_v, 'logicLow': vol_max_v <= vil_max_v,
              'overvoltage': output_max_v < input_abs_max_v,
              'pinCurrent': load_current_a <= pin_current_max_a}
    return {'passed': all(checks.values()), 'checks': checks,
            'conditions': 'Unidirectional push-pull interface; VOH/VOL must apply at stated load. Bank/port totals, power sequencing, undershoot and open-drain pullups need separate checks.'}


def power_budget(loads, capacity_a, reserve_fraction=0.2):
    number('capacity_a', capacity_a)
    fraction('reserve_fraction', reserve_fraction, True)
    if not loads:
        raise ValueError('At least one load required; missing loads are not zero')
    total = 0
    for load in loads:
        total += number('peakA', load['peakA'], inclusive=True) * number('count', load.get('count', 1))
    return {'peakA': total, 'availableA': capacity_a * (1 - reserve_fraction),
            'passed': total <= capacity_a * (1 - reserve_fraction), 'conditions': 'All peak loads simultaneous on one named rail'}


def decoupling(capacitance_f, voltage_rating_v, rail_max_v, source, conditions):
    for key, value in [('capacitance_f', capacitance_f), ('voltage_rating_v', voltage_rating_v), ('rail_max_v', rail_max_v)]:
        number(key, value)
    if not source or not conditions:
        raise ValueError('Datasheet citation and applicability conditions are required')
    return {'capacitanceF': capacitance_f, 'voltageRatingV': voltage_rating_v,
            'passed': voltage_rating_v > rail_max_v, 'source': source, 'conditions': conditions,
            'unverified': ['DC-bias derating', 'ESR/stability', 'placement/loop inductance']}


def check_pin_functions(pins, connections, external_power_nets=()):
    """pins: (ref,number)->function; graph is a complete supplied normalized net map."""
    allowed = {'power_in', 'power_out', 'input', 'output', 'bidirectional', 'passive', 'open_drain', 'ground', 'nc'}
    if any(value not in allowed for value in pins.values()):
        raise ValueError('Unknown pin function; inspect datasheet before validation')
    issues = []
    assigned = set()
    for net, endpoints in connections.items():
        functions = []
        for endpoint in endpoints:
            endpoint = tuple(endpoint)
            if endpoint not in pins or endpoint in assigned:
                raise ValueError('Missing physical pin or duplicate assignment')
            assigned.add(endpoint)
            functions.append(pins[endpoint])
        if 'nc' in functions:
            issues.append({'net': net, 'rule': 'NC_CONNECTED'})
        if functions.count('output') > 1:
            issues.append({'net': net, 'rule': 'MULTIPLE_PUSH_PULL_OUTPUTS'})
        if 'ground' in functions and 'power_out' in functions:
            issues.append({'net': net, 'rule': 'POWER_GROUND_SHORT'})
        if 'power_in' in functions and 'power_out' not in functions and net not in external_power_nets:
            issues.append({'net': net, 'rule': 'UNDRIVEN_POWER_INPUT'})
        if 'open_drain' in functions:
            issues.append({'net': net, 'rule': 'PULLUP_REVIEW_REQUIRED'})
    for endpoint, function in pins.items():
        if function != 'nc' and endpoint not in assigned:
            issues.append({'pin': endpoint, 'rule': 'UNCONNECTED_PIN_REQUIRES_REVIEW'})
    return {'passed': not issues, 'issues': issues, 'coverage': 'Conservative static pin functions; no simulation, voltage limits, mode multiplexing or sequencing verification'}
