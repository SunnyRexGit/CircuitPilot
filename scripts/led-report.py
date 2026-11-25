from pathlib import Path
import hashlib
import json
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from circuitpilot.design import plan_led

root = Path(__file__).resolve().parents[1]
input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'examples/led-input.json'
raw = input_path.read_bytes()
plan = plan_led(json.loads(raw))
output = root / 'reports'
output.mkdir(exist_ok=True)
(output / 'led-plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding='utf-8')
c = plan['calculations']
text = f'''# LED 电路规划与计算报告

状态：planned-unverified。未选定真实器件、未写入 EDA，不是成品电路验收。

输入：`{input_path.name}`，SHA256 `{hashlib.sha256(raw).hexdigest()}`。
参数来自输入文件，仅作演示；需用真实数据手册覆盖温度与电流工作点。

| 计算项 | 结果 |
|---|---:|
| 最小标称阻值 | {c['requiredResistanceOhm']:.6f} Ω |
| 向上选择 E24 标称阻值 | {c['selectedResistanceOhm']:.6f} Ω |
| 最小电流 | {1000*c['currentMinA']:.6f} mA |
| 最大电流 | {1000*c['currentMaxA']:.6f} mA |
| 电阻最坏功耗 | {1000*c['resistorWorstPowerW']:.6f} mW |
| 电阻额定功耗（输入值） | {1000*c['resistorRatedPowerW']:.6f} mW |
| 允许功耗比例 | {c['maxPowerFraction']:.2f} |
| 当前参数范围内计算检查 | {'通过' if c['passed'] else '不通过'} |

计算式：

```
R_nom >= (Vs_max - Vf_min) / (I_max * (1 - tolerance))
I_max = (Vs_max - Vf_min) / (R_nom * (1 - tolerance))
I_min = (Vs_min - Vf_max) / (R_nom * (1 + tolerance))
P_max = (Vs_max - Vf_min)^2 / (R_nom * (1 - tolerance))
```

拓扑：J1 正极 → R1 → D1 阳极；D1 阴极 → J1 负极。逻辑角色仍需映射为真实器件引脚编号。

未完成：真实库身份、LED/电阻数据手册及工作条件、物理引脚映射、原理图绘制回读、PCB、原生检查、保存重载、真实工程导出。结构化规范见同目录 `led-plan.json`。
'''
(output / 'led-report.md').write_text(text, encoding='utf-8')
print('Generated reports/led-plan.json and reports/led-report.md (planning only)')
