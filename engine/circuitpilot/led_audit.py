"""Condition-aware DC audit. Unknown evidence never becomes a device guarantee."""
import json
import math
from pathlib import Path
from .design import DesignSpec, Parameter
from .electrical import number, fraction, ordered, check_pin_functions


def load_facts(profile='m2-led'):
    files = {'m2-led':'m2-led-facts.json','led-1k1':'led-1k1-facts.json'}
    if profile not in files:
        raise ValueError('Unknown reviewed LED profile')
    return json.loads((Path(__file__).parent / 'data' / files[profile]).read_text(encoding='utf-8'))


def upper_e24(value):
    number('required resistance', value)
    exponent = math.floor(math.log10(value)) - 1
    values = [10,11,12,13,15,16,18,20,22,24,27,30,33,36,39,43,47,51,56,62,68,75,82,91]
    return min(v * 10**e for e in range(exponent, exponent+3) for v in values if v * 10**e >= value)


def passive_led_bounds(supply_max_v, resistance_ohm, tolerance):
    """0 <= Vf <= Vs, passive forward DC branch: no off-condition Vf minimum."""
    number('supply_max_v', supply_max_v)
    number('resistance_ohm', resistance_ohm)
    fraction('tolerance', tolerance, True)
    rmin = resistance_ohm * (1-tolerance)
    return {'resistanceMinOhm': rmin, 'currentMinA': 0.0,
            'currentMaxA': supply_max_v / rmin,
            'resistorWorstPowerW': supply_max_v**2 / rmin,
            'ledWorstPowerW': supply_max_v**2 / (4*rmin),
            'equations': ['I <= Vs_max/R_min', 'P_R <= Vs_max^2/R_min',
                          'P_LED = Vf*(Vs-Vf)/R <= Vs_max^2/(4*R_min)'],
            'conditions': ['Positive DC supply, passive forward series LED and resistor',
                           'Supplied resistance envelope must cover operating conditions',
                           'No brightness or positive minimum-current guarantee',
                           'Faults, transients and reversed supply are not covered']}


def plan_led_audit(inputs, facts=None):
    required = {'supplyMinV','supplyMaxV','targetMaxCurrentA','ambientC'}
    optional = {'additionalResistanceMargin','maxPowerFraction','profile'}
    if not isinstance(inputs, dict) or not required <= inputs.keys() or inputs.keys() - required - optional:
        raise ValueError('Required supplyMinV, supplyMaxV, targetMaxCurrentA, ambientC; unknown fields rejected')
    for key in required - {'ambientC'}:
        number(key, inputs[key])
    number('ambientC', inputs['ambientC'], minimum=-273.15)
    ordered('supply',inputs['supplyMinV'],inputs['supplyMaxV'])
    extra = fraction('additionalResistanceMargin', inputs.get('additionalResistanceMargin',.01), True)
    power_fraction = number('maxPowerFraction', inputs.get('maxPowerFraction',.5))
    if power_fraction > 1:
        raise ValueError('maxPowerFraction must be <= 1')
    facts = facts if facts is not None else load_facts(inputs.get('profile','m2-led'))
    r, led = facts['resistor'], facts['led']
    needed = ['resistanceOhm','initialTolerance','ratedPowerW','workingVoltageV']
    units = {'resistanceOhm':'ohm','initialTolerance':'ratio','ratedPowerW':'W',
             'workingVoltageV':'V','continuousCurrentA':'A','powerW':'W'}
    for item, keys in [(r,needed),(led,['continuousCurrentA','powerW'])]:
        for key in keys:
            fact = item['facts'].get(key)
            if not fact or not fact.get('source') or not fact.get('conditions'):
                raise ValueError(f'Missing sourced fact or applicability conditions: {key}')
            if fact.get('unit') != units[key]:
                raise ValueError(f'Fact unit mismatch: {key}')
            number(key, fact['value'])
    for item in (r,led,facts['connector']):
        if not all(item['identity'].get(k) for k in ('libraryUuid','uuid','datasheet','manufacturerPart','supplierId')):
            raise ValueError('Incomplete reviewed device identity')
    tolerance = fraction('effective resistance envelope',r['facts']['initialTolerance']['value']+extra, True)
    vs, target = inputs['supplyMaxV'],inputs['targetMaxCurrentA']
    required_r = vs/(target*(1-tolerance))
    selected = upper_e24(required_r)
    actual = passive_led_bounds(vs,r['facts']['resistanceOhm']['value'],tolerance)
    proposal = passive_led_bounds(vs,selected,tolerance)
    # The source's absolute ratings are at 25 C; do not extrapolate a derating curve.
    applicable = inputs['ambientC'] == led['ratingAmbientC'] and inputs['ambientC'] <= r['powerRatedAmbientMaxC']
    def checks(bounds):
        values = {
            'targetCurrent': bounds['currentMaxA'] <= target,
            'resistorPower': bounds['resistorWorstPowerW'] <= r['facts']['ratedPowerW']['value']*power_fraction,
            'resistorWorkingVoltage': vs <= r['facts']['workingVoltageV']['value'],
            'ledAbsoluteCurrent': bounds['currentMaxA'] < led['facts']['continuousCurrentA']['value'],
            'ledAbsolutePower': bounds['ledWorstPowerW'] < led['facts']['powerW']['value'],
        }
        return {k: ('pass' if value else 'fail') if applicable or k in ('targetCurrent','resistorWorkingVoltage') else 'unknown'
                for k,value in values.items()}
    actual['checks'],proposal['checks'] = checks(actual),checks(proposal)
    for result in (actual,proposal):
        result['passedForStatedModel'] = all(v=='pass' for v in result['checks'].values())
    proposal.update({'requiredResistanceOhm':required_r,'selectedResistanceOhm':selected,
                     'identity':None,'installedInEda':False,
                     'requiredReplacementSpecifications': {
                         'ratedPowerWAtStatedConditionsAtLeast':r['facts']['ratedPowerW']['value'],
                         'workingVoltageVAtLeast':r['facts']['workingVoltageV']['value'],
                         'effectiveOperatingResistanceToleranceAtMost':tolerance,
                         'ratingBasis':'Target specification based on reviewed existing series; not verified ratings of a selected replacement part'},
                     'candidateVerified':False})
    params = {k:Parameter(v,'V' if k.endswith('V') else 'A' if k.endswith('A') else 'degC',
                          'explicit','Caller supplied design requirement; acceptance runner records user confirmation')
              for k,v in inputs.items() if k in required}
    params.update({
        'effectiveResistanceTolerance':Parameter(tolerance,'ratio','derived','Datasheet initial tolerance + additional design-policy envelope; thermal/lifetime sufficiency requires review'),
        'additionalResistanceMargin':Parameter(extra,'ratio','explicit' if 'additionalResistanceMargin' in inputs else 'derived','Caller choice' if 'additionalResistanceMargin' in inputs else 'Conservative planning policy: additional 1%; not a manufacturer guarantee'),
        'maxPowerFraction':Parameter(power_fraction,'ratio','explicit' if 'maxPowerFraction' in inputs else 'derived','Design policy, not a datasheet fact'),
        'requiredResistanceOhm':Parameter(required_r,'ohm','derived','Vs_max/(I_target*(1-tolerance)); use Vf_min=0 conservative bound'),
        'selectedResistanceOhm':Parameter(selected,'ohm','derived','First E24 value >= required resistance'),
        'ledVfAtOperatingCurrent':Parameter(None,'V','unresolved','Datasheet 1.7..2.4 V is specified at 20 mA, not this operating current'),
        'minimumBrightness':Parameter(None,'mcd','unresolved','No applicable guaranteed light output at this operating current'),
        'boardSize':Parameter(None,'mm','unresolved','No board outline specified'),
    })
    connections = [
        {'net':'VCC','pins':[{'ref':'H1','pin':'1'},{'ref':'R1','pin':'1'}]},
        {'net':'LED_A','pins':[{'ref':'R1','pin':'2'},{'ref':'LED1','pin':'1'}]},
        {'net':'GND','pins':[{'ref':'LED1','pin':'2'},{'ref':'H1','pin':'2'}]},
    ]
    components = [{'ref':ref,'module':module,'role':role,'identity':item['identity'],
                   'physicalPins':item['physicalPins']}
                  for ref,module,role,item in [('H1','power','power_connector',facts['connector']),
                                             ('R1','indicator','series_resistor',r),('LED1','indicator','LED',led)]]
    components[1]['valueOhm'] = r['facts']['resistanceOhm']['value']
    unresolved = ['Resolve guaranteed LED operating Vf and brightness if a lower current/light-output bound is required',
                  'Select and verify the proposed replacement resistor identity, symbol and footprint before EDA mutation',
                  'Confirm resistor film temperature, resistance drift/envelope and board heat dissipation',
                  'Confirm connector mating contact, wire gauge, polarity and external supply capacity',
                  'Specify PCB outline, layers and manufacturing constraints']
    if not applicable:
        unresolved.append('No applicable LED absolute-rating derating data for requested ambient temperature')
    spec = DesignSpec('M2 LED circuit audit','Audit actual M2 inventory against supplied DC conditions',params,
        [{'id':'power'},{'id':'indicator'}],components,
        [{'name':'VCC','minV':inputs['supplyMinV'],'maxV':vs},{'name':'GND','minV':0,'maxV':0}],
        connections,{'units':'mm','layers':None,'outline':None},
        [{'kind':'max_current','valueA':target},{'kind':'resistor_power','fraction':power_fraction}],unresolved)
    pin_functions = {(c['ref'],p):'passive' for c in components for p in c['physicalPins']}
    pin_check = check_pin_functions(pin_functions,{n['net']:[(p['ref'],p['pin']) for p in n['pins']] for n in connections})
    return {'status':'audited-with-open-items','profile':inputs.get('profile','m2-led'),
            'readyForEda':False,'hardwareVerified':False,
            'designSpec':spec.as_dict(),'existingCircuit':actual,'proposal':proposal,'pinCheck':pin_check,
            'sources':facts['sources'],'reviewedFacts':facts,
            'warnings':['20 mA Vf data deliberately excluded from the 5 mA worst-case lower bound',
                        'Existing circuit failing a conservative bound is not proof of actual overcurrent',
                        'Proposal pass applies only to supplied resistance envelope and stated DC model; no hardware approval'],
            'coverage':'Deterministic DC upper bounds, sourced device identity and rating conditions; no EDA mutation or measured hardware'}
