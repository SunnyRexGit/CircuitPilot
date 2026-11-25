import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from circuitpilot.pcb_qa import verify_pcb, MIL, segment_distance

NETS={'VCC':[('H1','1'),('R1','1')],'LED_A':[('R1','2'),('LED1','1')],'GND':[('LED1','2'),('H1','2')]}
LIMITS={'widthMm':30,'heightMm':20,'clearanceMm':.2,'traceWidthMm':.3,'copperEdgeMm':.5}


def fixture():
    def line(name,a,b,layer=1):
        return {'primitiveId':name+str(a)+str(b),'net':name,'layer':layer,'lineWidth':.3/MIL,'startX':a[0]/MIL,'startY':a[1]/MIL,'endX':b[0]/MIL,'endY':b[1]/MIL}
    pads=[]
    for ref,pin,net,x,y in [('H1','1','VCC',6,11.25),('H1','2','GND',6,8.75),('R1','1','VCC',13,14),('R1','2','LED_A',15,14),('LED1','1','LED_A',22,14),('LED1','2','GND',24,14)]:
        pads.append({'primitiveId':ref+pin,'parentComponentPrimitiveId':ref,'padNumber':pin,'net':net,'layer':12 if ref=='H1' else 1,'x':x/MIL,'y':y/MIL,'rotation':0,'pad':['RECT',1/MIL,1/MIL,0]})
    paths={'VCC':[(6,11.25),(6,14),(13,14)],'LED_A':[(15,14),(22,14)],'GND':[(24,14),(26,14),(26,4),(6,4),(6,8.75)]}
    tracks=[line(net,path[i],path[i+1]) for net,path in paths.items() for i in range(len(path)-1)]
    corners=[(0,0),(30,0),(30,20),(0,20)]
    outline=[line('',corners[i],corners[(i+1)%4],11) for i in range(4)]
    return {'units':'mil','copperLayers':2,'components':[{'primitiveId':r,'designator':r} for r in ['H1','R1','LED1']],
            'componentPads':pads,'lines':tracks+outline,'boardOutline':{'lines':outline,'arcs':[],'polylines':[]},'pads':[],'arcs':[],'polylines':[],'vias':[]}


class PcbChecks(unittest.TestCase):
    def test_closed_route_passes_independent_geometry_and_inventory(self):
        result=verify_pcb(fixture(),NETS,LIMITS)
        self.assertTrue(result['passed'],result['issues'])
        self.assertTrue(all(result['connectedNets'].values()))

    def test_net_labels_do_not_prove_copper_connectivity(self):
        pcb=fixture();pcb['lines']=[l for l in pcb['lines'] if not(l['net']=='LED_A')]
        result=verify_pcb(pcb,NETS,LIMITS)
        self.assertFalse(result['connectedNets']['LED_A'])
        self.assertFalse(result['passed'])

    def test_gap_width_and_board_edge_are_checked(self):
        pcb=fixture();pcb['lines'][0]['endX']+=.01/MIL
        pcb['lines'][0]['lineWidth']=.1/MIL
        pcb['componentPads'][0]['x']=.1/MIL
        rules={i['rule'] for i in verify_pcb(pcb,NETS,LIMITS)['issues']}
        self.assertIn('TRACK_WIDTH',rules);self.assertIn('PAD_BOARD_EDGE',rules);self.assertIn('GEOMETRICALLY_UNROUTED',rules)

    def test_short_and_swapped_physical_net_map_fail(self):
        pcb=fixture();pcb['componentPads'][0]['net']='GND'
        self.assertFalse(verify_pcb(pcb,NETS,LIMITS)['passed'])
        self.assertEqual(segment_distance((0,0),(2,2),(0,2),(2,0)),0)
        pcb=fixture();pcb['lines'][0]['endX']=26/MIL;pcb['lines'][0]['endY']=4/MIL
        rules={i['rule'] for i in verify_pcb(pcb,NETS,LIMITS)['issues']}
        self.assertIn('TRACK_CLEARANCE',rules)

    def test_unsupported_geometry_and_wrong_outline_do_not_pass(self):
        pcb=fixture();pcb['vias']=[{}]
        with self.assertRaises(ValueError):verify_pcb(pcb,NETS,LIMITS)
        pcb=fixture();pcb['boardOutline']['lines'][0]['endX']=31/MIL
        self.assertFalse(verify_pcb(pcb,NETS,LIMITS)['passed'])

    def test_native_polyline_outline_and_duplicate_pad_views_are_supported(self):
        pcb=fixture()
        source=[0,0,'L',30/MIL,0,30/MIL,20/MIL,0,20/MIL,0,0]
        poly={'primitiveId':'outline','layer':11,'polygon':source}
        pcb['lines']=[l for l in pcb['lines'] if l['layer'] in (1,2)]
        pcb['polylines']=[poly];pcb['boardOutline']={'lines':[],'arcs':[],'polylines':[poly]}
        pcb['pads']=[dict(p) for p in pcb['componentPads']]
        self.assertTrue(verify_pcb(pcb,NETS,LIMITS)['passed'])
        pcb['boardOutline']['polylines'][0]['polygon']=source[:-2]
        with self.assertRaises(ValueError):verify_pcb(pcb,NETS,LIMITS)


if __name__=='__main__':unittest.main()
