"""Closed-loop numerical regression and timestep convergence, not board tests."""
import runpy
import unittest
from pathlib import Path

simulate=runpy.run_path(str(Path(__file__).resolve().parents[2]/'scripts/boost-switching-sim.py'))['simulate']

class SwitchingControlTests(unittest.TestCase):
    def test_quantized_cv_and_cc_with_resolution_check(self):
        for resistance in (24.0,18.0):
            _,coarse=simulate(5.0,resistance,substeps=8)
            _,fine=simulate(5.0,resistance,substeps=16)
            self.assertTrue(coarse['passed'],coarse)
            self.assertTrue(fine['passed'],fine)
            self.assertLess(abs(coarse['mean_vout']-fine['mean_vout']),0.12)
            self.assertLess(abs(coarse['mean_iout']-fine['mean_iout']),0.005)
            self.assertLess(fine['instantaneous_tail_pp_V'],0.6)
