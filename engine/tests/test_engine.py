import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from circuitpilot.electrical import led_resistor, regulator, gpio_compatibility, power_budget, decoupling, check_pin_functions
from circuitpilot.selection import evaluate_candidate
from circuitpilot.design import plan_led
from circuitpilot.layout import pcb_shelf_layout, route_grid
from circuitpilot.verification import compare_nets, Workflow, STAGES


class ElectricalTests(unittest.TestCase):
    def test_led_worst_case_and_power(self):
        result = led_resistor(4.75, 5.25, 1.8, 2.2, .01)
        self.assertEqual(result['selectedResistanceOhm'], 390)
        self.assertAlmostEqual(result['currentMaxA'], 3.45 / (390 * .95))
        self.assertLessEqual(result['currentMaxA'], .01)
        self.assertTrue(result['passed'])
        self.assertFalse(led_resistor(4.75, 5.25, 1.8, 2.2, .2, rated_power_w=.01)['passed'])

    def test_invalid_inputs(self):
        for supply in [True, float('nan'), float('inf'), -1, 2.0]:
            with self.assertRaises(ValueError):
                led_resistor(supply, 5.25, 1.8, 2.2, .01)
        with self.assertRaises(ValueError):
            led_resistor(6, 5, 1.8, 2.2, .01)

    def test_regulator_thermal_failure(self):
        result = regulator(4.75, 5.25, 3.3, .3, .5, .005, 6, 100, 60, 125)
        self.assertFalse(result['passed'])
        self.assertFalse(result['checks']['junctionTemperature'])

    def test_gpio_and_budget(self):
        self.assertFalse(gpio_compatibility(4.5, .2, 2.4, .8, 5.25, 3.6, .01, .02)['passed'])
        self.assertFalse(power_budget([{'peakA': .4, 'count': 2}], .9)['passed'])
        with self.assertRaises(ValueError):
            power_budget([], 1)

    def test_decoupling_requires_datasheet_basis(self):
        with self.assertRaises(ValueError):
            decoupling(1e-7, 10, 3.6, '', '')
        self.assertFalse(decoupling(1e-7, 3.3, 3.6, 'fixture datasheet page 2', 'fixture conditions')['passed'])

    def test_pin_functions_detect_output_conflicts_and_unknown_power(self):
        result = check_pin_functions({('U1', '1'): 'output', ('U2', '1'): 'output', ('U3', '1'): 'power_in'}, {'SIGNAL': [('U1', '1'), ('U2', '1')], 'VCC': [('U3', '1')]})
        self.assertFalse(result['passed'])
        self.assertEqual({x['rule'] for x in result['issues']}, {'MULTIPLE_PUSH_PULL_OUTPUTS', 'UNDRIVEN_POWER_INPUT'})

    def test_selection_does_not_accept_missing_facts_or_identity(self):
        constraints = [{'parameter': 'voltageRating', 'relation': '>=', 'value': 10, 'unit': 'V'}]
        self.assertFalse(evaluate_candidate({'identity': {}, 'facts': {}}, constraints)['acceptedForConstraints'])
        candidate = {'identity': {'libraryUuid': 'synthetic-test-library', 'uuid': 'synthetic-test-id', 'manufacturerPart': 'fixture only', 'datasheet': 'test fixture'},
                     'facts': {'voltageRating': {'value': 16, 'unit': 'V', 'source': 'fixture p1', 'conditions': 'test only'}}}
        self.assertTrue(evaluate_candidate(candidate, constraints)['acceptedForConstraints'])
        candidate['facts']['voltageRating']['unit'] = 'mV'
        self.assertFalse(evaluate_candidate(candidate, constraints)['acceptedForConstraints'])


class PlanningTests(unittest.TestCase):
    def test_design_never_invents_library_ids(self):
        plan = plan_led({'supplyMinV': 4.75, 'supplyMaxV': 5.25, 'ledVfMinV': 1.8, 'ledVfMaxV': 2.2, 'targetMaxCurrentA': .01})
        self.assertFalse(plan['readyForEda'])
        self.assertTrue(all(c['identity'] is None for c in plan['designSpec']['components']))
        self.assertEqual(plan['designSpec']['parameters']['resistance']['origin'], 'derived')
        self.assertEqual(plan['designSpec']['parameters']['boardSize']['origin'], 'unresolved')

    def test_net_graph_detects_short_and_nc(self):
        result = compare_nets({'VCC': [('J1', '1'), ('R1', '1')]}, {'GND': [('J1', '1'), ('R1', '1')]}, [('R1', '1')])
        self.assertFalse(result['passed'])
        self.assertEqual(len(result['errors']), 3)
        self.assertTrue(compare_nets({'GND': [('J1', '2')]}, {'GND': [('J1', '2')]})['passed'])

    def test_shelf_bounds_and_spacing(self):
        result = pcb_shelf_layout([{'ref': 'R1', 'widthMm': 4, 'heightMm': 2}, {'ref': 'D1', 'widthMm': 4, 'heightMm': 2}], 12, 6, 1)
        boxes = [p['bboxMm'] for p in result['placements']]
        self.assertGreaterEqual(boxes[1][0] - boxes[0][2], 1)
        with self.assertRaises(ValueError):
            pcb_shelf_layout([{'ref': 'U1', 'widthMm': 30, 'heightMm': 2}], 10, 10, 1)

    def test_router_avoids_inflated_obstacle_and_reports_no_route(self):
        result = route_grid([2, 5], [17, 5], 20, 15, [[8, 3, 10, 8]], 1, .2, .2)
        self.assertEqual(result['status'], 'proposal')
        for x, y in result['points']:
            self.assertFalse(7.7 <= x <= 10.3 and 2.7 <= y <= 8.3)
        self.assertEqual(route_grid([2, 5], [17, 5], 20, 15, [[8, 0, 10, 15]], 1, .2, .2)['status'], 'unroutable')

    def test_workflow_requires_evidence_and_reload(self):
        workflow = Workflow()
        with self.assertRaises(ValueError):
            workflow.advance('pcb', {'verified': True, 'artifact': 'fixture'})
        for stage in STAGES[:9]:
            workflow.advance(stage, {'verified': True, 'artifact': 'test fixture', 'passed': True})
        with self.assertRaises(ValueError):
            workflow.advance('save_reload', {'verified': True, 'artifact': 'fixture', 'saved': True})


if __name__ == '__main__':
    unittest.main()
