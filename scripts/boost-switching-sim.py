"""Cycle resolved Boost simulation. Ideal switch/diode plus explicit L DCR.

No PCB parasitics, MOSFET dynamics, eFuse analog ramp or hardware validation.
Numerical assumptions and every rejected case are preserved in the results.
"""
import csv
import json
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'engine'))
from circuitpilot.boost_control import BoostController

def simulate(vin=5.0, resistance=24.0, duration=5.0, substeps=8):
    controller=BoostController()
    il,vc=0.0,vin-0.5
    duty=0.0; connected=False; rows=[]
    peak=0.0
    ripple_low=float('inf');ripple_high=0.0
    def adc(value,fullscale): return int(max(0,min(4095,value/fullscale*4095)))*fullscale/4095
    for cycle in range(round(duration*100000)):
        if cycle%100==0:
            current=vc/resistance if connected else 0.0
            u=controller.step(adc(vc,3.3*189/39),adc(current,3.3),adc(vin,6.6),.001,efuse_fault=not connected)
            connected=not u.output_disconnect
            duty=int(u.duty*360)/360
            rows.append((cycle/100000,vc,current,il,duty,u.mode,u.fault))
        for on,dt in ((True,duty/100000),(False,(1-duty)/100000)):
            if not dt:continue
            dt/=substeps
            for _ in range(substeps):
                load=vc/resistance if connected else 0.0
                # A 10 kohm assumed bleeder represents divider/leakage only.
                load+=vc/10000
                conducting=not on and (il>0 or vin>vc+0.5)
                di=(vin-il*0.0533-(vc+0.5 if not on else 0))/33e-6
                if not on and not conducting:di=0
                next_i=max(0.0,il+di*dt)
                diode_i=(il+next_i)/2 if conducting else 0.0
                vc=max(0.0,vc+(diode_i-load)*dt/220.1e-6)
                il=next_i;peak=max(peak,il)
                if cycle>=(duration-.1)*100000:
                    ripple_low=min(ripple_low,vc);ripple_high=max(ripple_high,vc)
    tail=rows[-100:]
    v=sum(x[1] for x in tail)/len(tail); i=sum(x[2] for x in tail)/len(tail)
    passed=all(x[6] is None for x in rows) and all(
        abs(x[1]-12)<=.6 if resistance>=24 else abs(x[2]-.5)<=.025 for x in tail)
    passed=passed and ripple_high-ripple_low<=.6
    return rows,dict(vin=vin,load_ohm=resistance,mean_vout=v,mean_iout=i,
                     sampled_envelope_pp_V=max(x[1] for x in tail)-min(x[1] for x in tail),
                     instantaneous_tail_pp_V=ripple_high-ripple_low,
                     peak_inductor_A=peak,passed=passed,fault=rows[-1][6])

if __name__=='__main__':
    out=ROOT/'deliverables/boost-course-draft/switching-simulation';out.mkdir(exist_ok=True)
    results=[]
    for vin in (4.75,5.0,5.25):
        for r in (48.0,24.0,18.0):
            rows,summary=simulate(vin,r)
            with (out/f'vin{vin:g}_r{r:g}.csv').open('w',newline='',encoding='utf-8') as f:
                w=csv.writer(f);w.writerow(('time_s','vout_V','iout_A','inductor_A','duty','mode','fault'));w.writerows(rows)
            results.append(summary);print(summary,flush=True)
    (out/'results.json').write_text(json.dumps(dict(
        scope='Cycle resolved numerical experiment, not hardware evidence; controller is the Python reference',
        assumptions=dict(ADC_bits=12,ADC_Vref=3.3,PWM_counts=360,duration_s=5.0,L_H=33e-6,C_F=220.1e-6,DCR_ohm=.0533,diode_V=.5,
                         assumed_bleeder_ohm=10000,switching_Hz=100000,control_Hz=1000,substeps_per_phase=8),
        results=results),indent=2),encoding='utf-8')
