import unittest

from circuitpilot.boost_control import BoostController


class BoostControlTests(unittest.TestCase):
    def test_cc_voltage_drop_keeps_output_connected(self):
        c = BoostController()
        for _ in range(120):
            out = c.step(12, 0.2, 5, 0.001)
        self.assertFalse(out.output_disconnect)
        for _ in range(100):
            out = c.step(9, 0.51, 5, 0.001)
        self.assertEqual(out.mode, 'CC')
        self.assertFalse(out.output_disconnect)

    def test_shutdown_flag_and_startup_grace_then_fault(self):
        c = BoostController()
        for _ in range(120):
            out = c.step(5, 0, 5, 0.001, efuse_fault=True)
        self.assertIsNone(out.fault)
        out = c.step(12, 0, 5, 0.001, efuse_fault=True)
        self.assertFalse(out.output_disconnect)
        for _ in range(5):
            self.assertIsNone(c.step(12, 0, 5, 0.001, efuse_fault=True).fault)
        for _ in range(8):
            out = c.step(12, 0, 5, 0.001, efuse_fault=True)
        self.assertEqual(out.fault, 'EFUSE_FAULT')
        self.assertTrue(out.output_disconnect)

    def test_soft_start_and_voltage_ready(self):
        c = BoostController()
        first = c.step(0, 0, 5, 0.001)
        self.assertEqual(first.mode, 'SOFT_START')
        self.assertTrue(first.output_disconnect)
        self.assertLess(first.duty, c.duty_max)
        for _ in range(100):
            out = c.step(11.8, 0.2, 5, 0.001)
        self.assertFalse(out.output_disconnect)
        self.assertEqual(out.mode, 'CV')

    def test_current_limit_and_fault_latch(self):
        c = BoostController()
        c.elapsed = c.soft_start_seconds
        for _ in range(100):
            out = c.step(10, 0.55, 5, 0.001)
        self.assertEqual(out.mode, 'CC')
        self.assertLessEqual(out.duty, c.duty_max)
        fault = c.step(10, 0.2, 5, 0.001, hardware_ocp=True)
        self.assertEqual(fault.fault, 'HARDWARE_OCP')
        self.assertEqual(fault.duty, 0)
        self.assertTrue(fault.driver_disabled)
        self.assertTrue(c.step(10, 0.2, 5, 0.001).output_disconnect)
        c.reset()
        self.assertEqual(c.step(0, 0, 5, 0.001).mode, 'SOFT_START')

    def test_invalid_adc_and_ovp_fail_closed(self):
        for voltage, current, vin, fault in [
            (float('nan'), 0, 5, 'INVALID_SAMPLE'),
            (13.3, 0, 5, 'OUTPUT_OVERVOLTAGE'),
            (12, 0.8, 5, 'OUTPUT_OVERCURRENT'),
            (12, 0, 4.2, 'INPUT_OUT_OF_RANGE'),
        ]:
            out = BoostController().step(voltage, current, vin, 0.001)
            self.assertEqual(out.fault, fault)
            self.assertEqual(out.duty, 0)
            self.assertTrue(out.output_disconnect)


if __name__ == '__main__':
    unittest.main()
