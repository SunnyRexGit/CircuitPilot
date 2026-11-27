"""Generate a reproducible course review from the offline Boost planner."""
from pathlib import Path
import hashlib
import json
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from circuitpilot.boost import plan_boost

root = Path(__file__).resolve().parents[1]
input_path = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'examples/boost-course-input.json'
raw = input_path.read_bytes()
plan = plan_boost(json.loads(raw))
output = root / 'reports'
output.mkdir(exist_ok=True)
(output / 'boost-course-plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding='utf-8')
c = plan['calculations']
text = f'''# 5V 至 12V 0.5A Boost 恒流恒压课程设计阶段报告

输入文件：`{input_path.name}`；SHA256：`{hashlib.sha256(raw).hexdigest()}`。
状态：**{plan['status']}**。这是 CircuitPilot 的离线首轮方案与参数核算，不是已完成的原理图、PCB 或实物测试。

与原仓库 LED 示例相比，本案例新增了 Boost 的占空比、电感峰值电流、输出电容下限、功能模块与课程验收表。原仓库状态文件记录过复杂升压电源原理图回读，但 PCB、固件和性能测试未完成；本报告没有复用那些未发布的工程源文件或实机记录。

## 设计输入与计算

课程参考目标为输入 5V±5%、输出 12V±5%、恒流 0.5A±5%、约 6W、100kHz、纹波建议≤3%。输入 JSON 将效率 75% 与二极管压降 0.5V 标为**假设**，不是器件规格或实测值。

| 项目 | 首轮结果 | 依据 |
|---|---:|---|
| 额定输出功率 | {c['ratedPowerW']:.3f} W | 12V × 0.5A |
| 最低输入电压下平均输入电流 | {c['inputCurrentWorstA']:.3f} A | Pout / (η × Vin,min) |
| 占空比范围 | {c['dutyRange'][0]:.3f}–{c['dutyRange'][1]:.3f} | 理想连续模式加假设二极管压降 |
| 目标 30% 电感电流纹波所需最小电感 | {c['inductorMinimumH']*1e6:.2f} µH | Vin,min × Dmax / (f × ΔIL) |
| 采用 68µH 时电感电流纹波 | {c['rippleAt68uHA']:.3f} A | 首轮选值，需核对实物电感 |
| 采用 68µH 时峰值电感电流 | {c['inductorPeakAt68uHA']:.3f} A | Iin + ΔIL/2；暂不含瞬态余量 |
| 仅按电容性纹波估算的输出有效电容下限 | {c['outputCapacitanceEffectiveMinimumF']*1e6:.2f} µF | Iout × Dmax / (f × 0.03 × Vout) |

**器件预选条件。** 电感建议从 68µH 起，饱和电流必须超过计算峰值并留瞬态余量；MOSFET、二极管和输出电容须按电压尖峰、电流、温升及实际降额重新核定。二极管压降、效率、有效电容、开关损耗和环路稳定性都需要真实器件数据或实验验证。这里没有虚构库 UUID 或具体型号。

## 功能架构与关键难点

5V 输入与保护 → 电感、MOSFET、二极管 Boost 功率级 → 输出电容 → 电流检测 → 独立输出断开开关 → 负载。MCU 读取输出电压和电流，经数字 PI 计算 PWM；门极驱动、硬件逐周期限流、软启动和故障锁定需单独设计。CC/CV 可由两个限幅环路取较小占空比指令，实际离散增益须通过模型与波形调试。

**短路限制。** Boost 在 PWM 关闭时仍有输入经电感和二极管到输出的通路；仅靠 PWM 停止或 PI 恒流不能保证短路安全。输入已提出独立输出断开功能；其实际开关额定值、驱动方式和故障切断时序仍未验证。安全验收门禁：**未通过，待实物或仿真验证**。

## 对照课程考核

| 模块与权重 | 当前证据 | 下一步验收 |
|---|---|---|
| 系统设计 30% | 输入、模块、拓扑、首轮参数计算及约束已生成 | 真实器件选型、损耗热预算、系统框图和方案复核 |
| 原理图 25% | 仅功能网络意图，无物理引脚与真实器件 | 在 EDA 完成驱动、采样、MCU、接口与保护；网表逐脚核对、原生检查、保存重载 |
| PCB 30% | 指定两层，未生成板文件 | 依据真实封装布局布线；检查功率回路、地回流、采样和间距；原生 DRC 与源文件 |
| 程序联调 15% | 已提出 PWM、ADC、PI、保护状态机要求 | 编译固件并测 ADC/PWM；仿真或实物测 CC/CV、软启动、故障响应 |

## 记录与未覆盖项

需在 4.75V、5.00V、5.25V 输入及轻载、额定点、CC 限流点测 Vout、Iout、纹波、效率和温升，另记录短路保护与恢复。目标值是课程参考，**没有测量数据时不能宣称达标**。本报告仅覆盖离线设计，不代表现场或实物通过；公开现场示例与范围见仓库 `NATIVE_ACCEPTANCE.md`。结构化设计见 `boost-course-plan.json`。
'''
(output / 'boost-course-report.md').write_text(text, encoding='utf-8')
print('Generated reports/boost-course-plan.json and reports/boost-course-report.md (planning only)')
