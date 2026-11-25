import sys
import unittest
from fractions import Fraction
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from circuitpilot.led_audit import plan_led_audit, load_facts, passive_led_bounds, upper_e24

INPUT = {'supplyMinV':4.75,'supplyMaxV':5.25,'targetMaxCurrentA':.005,'ambientC':25}


class AuditTests(unittest.TestCase):
    def test_independent_rational_oracle_and_actual_inventory_rejection(self):
        result = plan_led_audit(INPUT)
        actual,proposal = result['existingCircuit'],result['proposal']
        self.assertAlmostEqual(actual['currentMaxA'],float(Fraction(21,4)/980))
        self.assertFalse(actual['passedForStatedModel'])
        self.assertEqual(actual['checks']['targetCurrent'],'fail')
        self.assertEqual(proposal['selectedResistanceOhm'],1100)
        self.assertAlmostEqual(proposal['requiredResistanceOhm'],float(Fraction(7500,7)))
        self.assertAlmostEqual(proposal['currentMaxA'],float(Fraction(21,4)/1078))
        self.assertAlmostEqual(proposal['resistorWorstPowerW'],float(Fraction(441,16)/1078))
        self.assertAlmostEqual(proposal['ledWorstPowerW'],float(Fraction(441,16)/(4*1078)))
        self.assertTrue(proposal['passedForStatedModel'])
        self.assertIsNone(proposal['identity'])
        self.assertFalse(result['readyForEda'])
        self.assertFalse(result['hardwareVerified'])

    def test_off_condition_vf_is_not_silently_used_as_operating_bound(self):
        facts=load_facts()
        facts['led']['facts']['forwardVoltage']['minV']=2.4
        result=plan_led_audit(INPUT,facts)
        self.assertGreater(result['existingCircuit']['currentMaxA'],.005)
        params=result['designSpec']['parameters']
        self.assertEqual(params['supplyMaxV']['origin'],'explicit')
        self.assertEqual(params['selectedResistanceOhm']['origin'],'derived')
        self.assertEqual(params['ledVfAtOperatingCurrent']['origin'],'unresolved')
        self.assertIsNone(params['ledVfAtOperatingCurrent']['value'])
        self.assertEqual(result['proposal']['currentMinA'],0)

    def test_temperature_outside_rating_conditions_stays_unknown(self):
        result=plan_led_audit({**INPUT,'ambientC':85})
        self.assertEqual(result['proposal']['checks']['ledAbsoluteCurrent'],'unknown')
        self.assertEqual(result['proposal']['checks']['resistorPower'],'unknown')
        self.assertFalse(result['proposal']['passedForStatedModel'])

    def test_missing_sources_units_or_identity_fail_closed(self):
        for kind in ['source','unit','identity']:
            facts=load_facts()
            if kind=='source': del facts['resistor']['facts']['ratedPowerW']['source']
            if kind=='unit': facts['resistor']['facts']['ratedPowerW']['unit']='mW'
            if kind=='identity': facts['led']['identity']['uuid']=''
            with self.assertRaises(ValueError): plan_led_audit(INPUT,facts)

    def test_wrong_physical_pin_map_is_not_accepted(self):
        for pins in [['1','3'],['1','1'],[]]:
            facts=load_facts()
            facts['led']['physicalPins']=pins
            with self.assertRaises(ValueError): plan_led_audit(INPUT,facts)

    def test_replacement_profile_is_distinct_and_passes_stated_current_model(self):
        result=plan_led_audit({**INPUT,'profile':'led-1k1'})
        self.assertEqual(result['profile'],'led-1k1')
        r=next(c for c in result['designSpec']['components'] if c['ref']=='R1')
        self.assertEqual(r['identity']['manufacturerPart'],'CRCW08051K10FKEA')
        self.assertEqual(r['valueOhm'],1100)
        self.assertTrue(result['existingCircuit']['passedForStatedModel'])
        self.assertAlmostEqual(result['existingCircuit']['currentMaxA'],5.25/1078)
        self.assertFalse(result['hardwareVerified'])
        self.assertFalse(plan_led_audit(INPUT)['existingCircuit']['passedForStatedModel'])
        with self.assertRaises(ValueError): plan_led_audit({**INPUT,'profile':'../../arbitrary-file'})

    def test_invalid_conditions_and_envelopes_rejected(self):
        for change in [{'supplyMinV':6},{'targetMaxCurrentA':True},{'ambientC':float('nan')},
                       {'additionalResistanceMargin':1},{'maxPowerFraction':1.1},{'unrecognized':5}]:
            with self.assertRaises(ValueError): plan_led_audit({**INPUT,**change})

    def test_power_violation_and_e24_rounding(self):
        result=plan_led_audit({**INPUT,'maxPowerFraction':.01})
        self.assertEqual(result['proposal']['checks']['resistorPower'],'fail')
        self.assertFalse(result['proposal']['passedForStatedModel'])
        for required,expected in [(1100,1100),(1100.001,1200),(.11,.11),(1e6,1e6)]:
            self.assertEqual(upper_e24(required),expected)

    def test_led_power_bound_covers_all_passive_forward_drops(self):
        bound=passive_led_bounds(5.25,1100,.02)
        for index in range(1001):
            vf=5.25*index/1000
            current=(5.25-vf)/1078
            self.assertLessEqual(current,bound['currentMaxA'])
            self.assertLessEqual(vf*current,bound['ledWorstPowerW']+1e-12)


if __name__=='__main__': unittest.main()
