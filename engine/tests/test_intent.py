import unittest
from circuitpilot.intent import plan_description

class NaturalLanguageIntentTests(unittest.TestCase):
    def plan(self,text):return plan_description({'description':text})
    def test_three_explicit_circuits_and_conservative_led(self):
        led=self.plan('5V供电，LED指示灯，电流上限5mA，30x20mm双层板')
        self.assertTrue(led['readyForLibraryBinding']);self.assertEqual(led['calculations']['resistanceOhm'],1100)
        self.assertLessEqual(led['calculations']['currentUpperBoundA'],.005)
        d=self.plan('5V输入，上臂10kohm下臂18kohm分压，ADC上限3.3V，30x20mm双层板')
        self.assertTrue(d['readyForLibraryBinding']);self.assertLess(d['calculations']['outputWorstCaseMaxV'],3.3)
        r=self.plan('3.3V信号，1kHz RC低通，R为1kohm，C为160nF，30x20mm双层板')
        self.assertTrue(r['readyForLibraryBinding']);self.assertAlmostEqual(r['calculations']['cutoffHz'],994.718,places=2)
        for p in (led,d,r):
            self.assertFalse(p['readyForEda']);self.assertFalse(p['hardwareVerified'])
            self.assertTrue(all(x['identity'] is None for x in p['intent']['components']))
    def test_unknown_ambiguous_missing_and_unsafe_are_not_ready(self):
        for text in ('设计一个电源','LED分压电路','LED 5V','5V输入10kohm 100kohm分压 ADC上限3.3V 30x20mm双层板'):
            self.assertFalse(self.plan(text).get('readyForLibraryBinding',False))
        with self.assertRaises(ValueError):self.plan('220V LED 5mA 30x20mm双层板')
        self.assertFalse(self.plan('5V ±5% LED 5mA 30x20mm双层板')['readyForLibraryBinding'])
        self.assertFalse(self.plan('5V 10kohm 18kohm 分压 5%电阻 ADC上限3.3V 30x20mm双层板')['readyForLibraryBinding'])
    def test_units_equivalence_and_deterministic_hash(self):
        a=self.plan('5V LED 5mA 30x20mm 2 layers')
        b=self.plan('5伏 LED 0.005安培 30×20mm 双层板')
        self.assertEqual(a['calculations'],b['calculations'])
        self.assertEqual(a['intentSha256'],self.plan('5V LED 5mA 30x20mm 2 layers')['intentSha256'])
    def test_extra_semantic_requirements_are_not_silently_replaced_by_a_template(self):
        for text in ('5V蓝色LED 5mA 30x20mm双层板','5V RGB LED 5mA 30x20mm双层板',
                     '5V 2个LED 5mA 30x20mm双层板','5V LED闪烁 5mA 30x20mm双层板',
                     '5V输入10kohm 18kohm分压 ADC上限3.3V 加运放缓冲 30x20mm双层板',
                     '3.3V 1kHz RC低通 R为1kohm C为160nF 电阻5% 电容1% 30x20mm双层板'):
            with self.subTest(text=text):self.assertFalse(self.plan(text)['readyForLibraryBinding'])
