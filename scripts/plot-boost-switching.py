import csv
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
folder=Path(__file__).resolve().parents[1]/'deliverables/boost-course-draft/switching-simulation'
fig,axes=plt.subplots(3,1,figsize=(9,8),sharex=True,layout='constrained')
for load in (48,24,18):
    with (folder/f'vin5_r{load}.csv').open() as f:rows=list(csv.DictReader(f))
    t=[float(r['time_s']) for r in rows]
    for ax,key in zip(axes,('vout_V','iout_A','duty')):
        ax.plot(t,[float(r[key]) for r in rows],label=f'{load} ohm',linewidth=1)
axes[0].set_ylabel('Output voltage (V)');axes[1].set_ylabel('Output current (A)');axes[2].set_ylabel('Duty');axes[2].set_xlabel('Time (s)')
axes[0].axhline(12,color='black',linestyle='--',linewidth=.7)
axes[1].axhline(.5,color='black',linestyle='--',linewidth=.7)
for ax in axes:ax.grid(alpha=.25);ax.legend(loc='lower right',ncols=3)
fig.suptitle('5 V Boost numerical model with ADC and PWM quantization\nSimulation only; ideal switch/diode, no PCB parasitics or capacitor ESR')
fig.savefig(folder/'control-waveforms.png',dpi=160)
