"""Bounded natural-language front end for reviewed small-circuit topologies.

The MCP host LLM handles unrestricted conversation. This deterministic parser
extracts explicit quantities for three supported families and refuses unknowns.
It never invents library IDs, pin numbers or component ratings.
"""
import hashlib
import math
import re
import unicodedata

PAT=r'(\d+(?:\.\d+)?)\s*(meg|m|k|u|n|p)?\s*'

def quantities(text,unit):
    scale={'':1,'k':1e3,'meg':1e6,'m':1e-3,'u':1e-6,'n':1e-9,'p':1e-12}
    unit=unit.replace(r'\b',r'(?![A-Za-z])')
    return [float(n)*scale[prefix.lower()] for n,prefix in re.findall(PAT+'(?:'+unit+')',text,re.I)]

def plan_description(data):
    if not isinstance(data,dict) or set(data)-{'description'}:raise ValueError('Expected description only')
    original=data.get('description','')
    if not isinstance(original,str) or not 1<=len(original)<=4000:raise ValueError('Description length must be 1..4000')
    text=unicodedata.normalize('NFKC',original).replace('Ω','ohm').replace('ω','ohm').replace('µ','u').replace('μ','u')
    families=[name for name,pattern in [('led',r'LED|指示灯|发光二极管'),('divider',r'分压|divider'),('rc_lowpass',r'低通|low[ -]?pass')] if re.search(pattern,text,re.I)]
    if len(families)!=1:
        return dict(status='needs-clarification' if len(families)>1 else 'unsupported',readyForEda=False,
                    description=original,unresolved=['Choose one supported topology: LED, resistor divider, RC low-pass'],hardwareVerified=False)
    family=families[0]; missing=[]; assumptions=[]; parts=[]; nets=[]; calc={}; checks=[]
    if re.search(r'运放|缓冲|比较器|稳压|反接|隔离|单片机|闪烁|GPIO|PWM|USB|UART|I2C|SPI|MCU|op.?amp|buffer|blink|regulator',text,re.I):
        missing.append('Additional active/interface/behavior requirements are outside these passive topology profiles; use a structured design instead of silently dropping them')
    if family=='led' and re.search(r'蓝|绿|白|紫|黄|RGB|三色|双色|\b(?:blue|green|white|yellow|purple)\b|(?:[2-9]|\d{2,})\s*(?:个|颗|路|只)\s*(?:LED|指示灯|发光)',text,re.I):
        missing.append('Reviewed automatic LED profile is one red LED only; requested color/count needs a different verified part/topology')
    if family=='rc_lowpass':
        if re.search(r'(?:截止|cutoff|频率|frequency).{0,12}(?:误差|error|精度).{0,12}%',text,re.I):
            missing.append('Explicit cutoff accuracy needs a structured tolerance calculation')
        for pattern,expected in [(r'(?:电阻|resistor|R)\s*(?:公差|tolerance)?\s*(\d+(?:\.\d+)?)\s*%',1),(r'(?:电容|capacitor|C)\s*(?:公差|tolerance)?\s*(\d+(?:\.\d+)?)\s*%',5)]:
            if any(float(v)!=expected for v in re.findall(pattern,text,re.I)):
                missing.append('Explicit R/C tolerance differs from the reviewed 1% resistor / 5% capacitor profile')
    percentages=[float(v) for v in re.findall(r'(\d+(?:\.\d+)?)\s*%',text)]
    if percentages and (family!='rc_lowpass' and any(v!=1 for v in percentages) or family=='rc_lowpass' and any(v not in (1,5) for v in percentages)):
        missing.append('Unsupported explicit tolerance: use the structured planner for tolerance values outside this topology profile')
    volts=quantities(text,r'V\b|伏')
    if not volts:missing.append('Explicit supply/input voltage in V')
    supply=volts[0] if volts else None
    if len(volts)>(2 if family=='divider' else 1):missing.append('Multiple voltage quantities are ambiguous in this bounded parser')
    if supply is not None and not 0<supply<=60:raise ValueError('Supported supply/input voltage is (0,60] V')
    size=re.search(r'(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)\s*mm',text)
    if not size:missing.append('Explicit rectangular board size, e.g. 30x20mm')
    layers=2 if re.search(r'双层|两层|2\s*layer',text,re.I) else None
    if layers is None:missing.append('Explicit two-layer PCB requirement')
    pcb=dict(units='mm',widthMm=float(size[1]) if size else None,heightMm=float(size[2]) if size else None,layers=layers)
    if size and not all(10<=pcb[k]<=200 for k in ('widthMm','heightMm')):raise ValueError('Board dimensions must be 10..200 mm')
    if re.search(r'±|\+/-|输入范围|供电范围',text):missing.append('Supply range syntax is not supported here; provide an explicit worst-case maximum voltage')
    def part(ref,role,value,roles):parts.append(dict(ref=ref,role=role,value=value,pinRoles=roles,identity=None))
    def net(name,*pins):nets.append(dict(name=name,pins=[dict(ref=r,role=p) for r,p in pins]))
    part('J1','input_connector',None,['positive','return'])
    if family=='led':
        currents=quantities(text,r'A\b|安培');limit=currents[0] if currents else None
        if not limit:missing.append('Explicit maximum LED current in mA')
        tol=re.search(r'(?:电阻|resistor)\s*(?:公差|tolerance)?\s*(\d+(?:\.\d+)?)\s*%',text,re.I)
        tolerance=float(tol[1])/100 if tol else .01
        if not tol:assumptions.append('Resistor initial tolerance 1%; must match selected real part')
        if not 0<=tolerance<=.2:raise ValueError('Resistor tolerance outside [0,20%]')
        if limit is not None and not 0<limit<=.02:raise ValueError('Supported LED maximum current is (0,20] mA')
        # Use Vf=0 as a conservative passive LED current upper bound, not a
        # guessed red/blue LED forward voltage at an unspecified current.
        resistance=None
        if supply and limit:
            minimum=supply/(limit*(1-tolerance))
            e24=[10,11,12,13,15,16,18,20,22,24,27,30,33,36,39,43,47,51,56,62,68,75,82,91]
            resistance=min(v*10**exp for exp in range(-1,8) for v in e24 if v*10**exp>=minimum)
            upper=supply/(resistance*(1-tolerance));power=supply**2/(resistance*(1-tolerance))
            calc=dict(resistanceOhm=resistance,currentUpperBoundA=upper,resistorPowerUpperBoundW=power,
                      model='Passive forward LED, Vf >= 0; worst-case initial resistor tolerance only; brightness not guaranteed')
            checks.append(dict(name='current_upper_bound',passed=upper<=limit))
        part('R1','resistor',dict(ohm=resistance,tolerance=tolerance),['a','b'])
        part('LED1','led',None,['anode','cathode'])
        net('VIN',('J1','positive'),('R1','a'));net('LED_A',('R1','b'),('LED1','anode'));net('GND',('LED1','cathode'),('J1','return'))
    else:
        resistors=quantities(text,r'ohm\b|欧姆|欧')
        if family=='divider':
            if len(resistors)!=2:missing.append('Two ordered resistor values: top then bottom, in kohm/ohm')
            if len(volts)<2:missing.append('Explicit ADC maximum voltage after input voltage')
            part('R1','resistor',dict(ohm=resistors[0] if len(resistors)==2 else None,tolerance=.01),['a','b'])
            part('R2','resistor',dict(ohm=resistors[1] if len(resistors)==2 else None,tolerance=.01),['a','b'])
            part('J2','output_connector',None,['positive','return'])
            assumptions+=['Resistor tolerances 1%; unloaded output; ADC input impedance and acquisition time require review']
            if supply and len(resistors)==2 and len(volts)>=2:
                top,bottom=resistors
                if min(top,bottom)<=0:raise ValueError('Resistors must be positive')
                v=supply*bottom/(top+bottom);upper=supply*bottom*1.01/(top*.99+bottom*1.01)
                calc=dict(outputNominalV=v,outputWorstCaseMaxV=upper,adcMaxV=volts[1],theveninOhm=top*bottom/(top+bottom))
                checks.append(dict(name='adc_max_voltage',passed=upper<=volts[1]))
            net('VIN',('J1','positive'),('R1','a'));net('ADC',('R1','b'),('R2','a'),('J2','positive'));net('GND',('R2','b'),('J1','return'),('J2','return'))
        else:
            caps=quantities(text,r'F\b|法拉');freqs=quantities(text,r'Hz\b|赫兹')
            if len(resistors)!=1 or len(caps)!=1:missing.append('Explicit R and C values, e.g. 1kohm and 160nF')
            if len(freqs)!=1:missing.append('Explicit nominal cutoff target in Hz')
            assumptions+=['Resistor tolerance 1%, capacitor tolerance 5%; ideal voltage source and high-impedance load']
            if supply and len(resistors)==len(caps)==len(freqs)==1:
                r,c,target=resistors[0],caps[0],freqs[0]
                if min(r,c,target)<=0:raise ValueError('R, C and cutoff must be positive')
                fc=1/(2*math.pi*r*c)
                calc=dict(cutoffHz=fc,cutoffMinHz=fc/(1.01*1.05),cutoffMaxHz=fc/(.99*.95),targetHz=target)
                checks.append(dict(name='nominal_cutoff_within_10_percent',passed=abs(fc-target)<=target*.1))
            part('R1','resistor',dict(ohm=resistors[0] if len(resistors)==1 else None,tolerance=.01),['a','b'])
            part('C1','capacitor',dict(farad=caps[0] if len(caps)==1 else None,tolerance=.05),['a','b'])
            part('J2','output_connector',None,['positive','return'])
            net('VIN',('J1','positive'),('R1','a'));net('FILTERED',('R1','b'),('C1','a'),('J2','positive'));net('GND',('C1','b'),('J1','return'),('J2','return'))
    ready=not missing and bool(checks) and all(c['passed'] for c in checks)
    intent=dict(schemaVersion='1.0',family=family,description=original,components=parts,nets=nets,pcb=pcb)
    digest=hashlib.sha256(__import__('json').dumps(intent,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    return dict(status='intent-validated' if ready else 'needs-clarification' if missing else 'electrical-check-failed',
                intent=intent,intentSha256=digest,calculations=calc,checks=checks,assumptions=assumptions,
                unresolved=missing,readyForEda=False,readyForLibraryBinding=ready,hardwareVerified=False,
                nextSteps=['Resolve real device and footprint identities','Bind logical pin roles to observed physical pins',
                           'Create isolated schematic and PCB; read back full net graph','Check actual copper geometry, native DRC and save/reload'],
                coverage='Three deterministic topology parsers; host LLM interprets unrestricted language. No autonomous general circuit synthesis or EDA write in this tool.')
