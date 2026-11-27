import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from circuitpilot.boost import plan_boost


INPUT = {
    'inputMinV': 4.75, 'inputMaxV': 5.25, 'outputV': 12,
    'currentLimitA': .5, 'switchingHz': 100000,
    'efficiencyAssumption': .75, 'diodeDropAssumptionV': .5,
    'inductorRippleRatio': .3, 'voltageRippleFraction': .03,
    'outputDisconnect': True,
}


class BoostTests(unittest.TestCase):
    def test_course_case_and_unverified_boundary(self):
        result = plan_boost(INPUT)
        self.assertEqual(result['calculations']['ratedPowerW'], 6)
        self.assertAlmostEqual(result['calculations']['inputCurrentWorstA'], 6 / (.75 * 4.75))
        self.assertLess(result['calculations']['inductorMinimumH'], 68e-6)
        self.assertGreater(result['calculations']['inductorPeakAt68uHA'], 1.8)
        self.assertFalse(result['courseSafetyGatePassed'])
        self.assertTrue(result['checks']['shortCircuitIsolationSpecified'])
        self.assertFalse(result['readyForEda'])
        self.assertTrue(all(c['identity'] is None for c in result['designSpec']['components']))

    def test_short_circuit_gate_and_invalid_conditions(self):
        self.assertFalse(plan_boost({**INPUT, 'outputDisconnect': False})['checks']['shortCircuitIsolationSpecified'])
        for bad in [
            {**INPUT, 'inputMinV': 5.5},
            {**INPUT, 'outputV': 5},
            {**INPUT, 'efficiencyAssumption': 1},
            {**INPUT, 'switchingHz': 0},
            {**INPUT, 'outputDisconnect': 1},
            {**INPUT, 'unknown': 1},
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                plan_boost(bad)


if __name__ == '__main__':
    unittest.main()
