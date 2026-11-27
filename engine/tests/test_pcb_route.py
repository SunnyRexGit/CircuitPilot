import copy
import unittest
from circuitpilot.pcb_route import plan_pcb_routes
from test_pcb_qa import fixture,NETS,LIMITS

class GenericPcbRouteTests(unittest.TestCase):
    def empty(self):
        p=fixture();p['lines']=[l for l in p['lines'] if l['layer']==11];return p
    def test_routes_observed_geometry_and_checks_connectivity(self):
        p=self.empty();before=copy.deepcopy(p)
        r=plan_pcb_routes(dict(pcb=p,expectedNets=NETS,constraints=LIMITS))
        self.assertTrue(r['readyToApply'],r)
        self.assertTrue(all(r['checks']['connectedNets'].values()))
        self.assertFalse(r['nativeDrcVerified']);self.assertEqual(before,p)
    def test_existing_copper_unknown_pads_and_wrong_net_stop(self):
        for mutate in (lambda p:p['componentPads'][0].update(net='WRONG'),
                       lambda p:p['componentPads'][0].update(layer=2)):
            p=self.empty();mutate(p)
            try:r=plan_pcb_routes(dict(pcb=p,expectedNets=NETS,constraints=LIMITS))
            except ValueError:continue
            self.assertFalse(r['readyToApply'])
        with self.assertRaises(ValueError):plan_pcb_routes(dict(pcb=fixture(),expectedNets=NETS,constraints=LIMITS))
