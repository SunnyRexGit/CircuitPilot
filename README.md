# CircuitPilot

通过 Codex 等 MCP 客户端操作嘉立创 EDA 专业版的独立开发原型。版本 **0.3.3**，MIT 许可证。

主智能体根据用户需求规划任务并调用专业技能：规划 → 选型计算 → EDA 绘图/布局布线 → 独立复核，发现问题回到相应阶段修正。主智能体由 Codex 等宿主模型承担；TypeScript MCP/Bridge/Connector 调用官方 API；Python 负责确定性计算。架构与边界见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 最新现场示例：NE555 脉冲发生器

> 5V 供电，设计约 1kHz 的 NE555 脉冲发生器，带电源和输出状态指示灯、去耦及输出接口，50×35mm 双层板。

主智能体规划任务并加载规划、选型计算、EDA、复核技能，再以完整物理脚图执行。示例使用真实 TI NE555P、真实封装与焊盘；过程中回读并修正布局和连接问题，最终通过现场软件验收。

![NE555 实际 PCB，红色顶层、蓝色底层](docs/examples/ne555/pcb.png)

| 项目 | 实际结果 |
|---|---|
| 规模 | 13 个器件、32 个焊盘、8 个网络 |
| PCB | 50×35mm 双层，78 段铜线、3 个过孔 |
| 原理图 | 完整物理脚网络、原生检查、保存重载通过 |
| PCB 验收 | 独立连通/几何、原生 DRC、最终保存重载通过 |
| 理想 RC 模型 | 约 988.15Hz、占空比 53.42%；不是 SPICE 或实测 |

[查看示例、原理图与模型波形](docs/examples/ne555/README.md) · [下载公开示例包](docs/downloads/CircuitPilot-NE555-public-example.zip) · [下载 0.3.3 扩展](docs/downloads/CircuitPilot-0.3.3.eext)

本例在嘉立创专业版 **4.1.78 / Connector 0.3.3** 验证。原生导入由用户确认，其余步骤通过 typed API 执行；期间发生过失败和恢复，不能称为一次无人干预成功。未进行制板、焊接、功能或 EMC 实测。公开包包含此新板的图面、Gerber、BOM、网表和可复核的观测投影，原生整项目及本机运行日志不公开。

另一个已完成的例子是 [RC 低通板](docs/examples/rc-lowpass/README.md)：30×20mm，4 个器件、8 个焊盘、22 段铜线，原生 DRC 和保存重载通过。逐项范围见 [现场验收说明](NATIVE_ACCEPTANCE.md)。

## 安装与启动

需要 Node.js ≥22、Python ≥3.10，以及支持扩展的嘉立创 EDA 专业版。主要实测 Windows 11 / EDA 桌面版 4.1.78；其他版本需要另外验证。首次安装依赖需要联网。

在解压后的项目目录，用 PowerShell 运行：

```powershell
npm.cmd ci
npm.cmd run build
node scripts/setup.mjs
node dist/bridge/main.js
```

1. 在 EDA 扩展管理器导入 `artifacts/CircuitPilot-0.3.3.eext`，启用扩展及外部交互权限。
2. 打开原理图并点击画布。选择 CircuitPilot → 配置 Token 并连接，填写本机 `runtime/local.json` 的 token。
3. 在 MCP 客户端添加 `runtime/mcp-config.json` 中生成的服务配置，然后重载客户端的 MCP 服务。
4. 保持 Bridge 终端运行。在另一终端执行 `npm.cmd run test:live`，验证真实工程读取。失败不会返回假数据。

默认只读。需要实际设计写入时，先在原终端按 Ctrl+C 停止 Bridge，再运行：

```powershell
$env:CIRCUITPILOT_ALLOW_WRITES='1'
node dist/bridge/main.js
```

也可使用 `powershell -ExecutionPolicy Bypass -File scripts/start-bridge.ps1 -AllowWrites` 完成配置并启动。Bridge 只监听 127.0.0.1:48123，一次接入一个扩展。token、日志和用户工程不会随软件包分发。

## 使用方式

先让宿主模型按照 `skills/circuitpilot/SKILL.md` 理解完整需求，再规划任务、加载所选技能并调用实际工具。基础板执行器只在适合该需求时使用。

| MCP 工具 | 能力与边界 |
|---|---|
| `plan_board_workflow` | 依据宿主提取的需求生成任务依赖、技能选择、验收条件及失败回退阶段。适用于一般电路板需求；返回计划，不宣称已执行 |
| `list_board_skills` / `load_board_skill` | 检查真实技能文件并加载说明，交由宿主模型遵循并调用工具。登记四个 CircuitPilot 技能和本机 easyeda-agent；加载不等于执行 |
| `connect_pin_to_net` | 依据真实脚号、脚名和坐标创建短桩与具名端口；拒绝接触异网导线和其他物理脚。仍须完整网表对账，不证明符号本体或文字无碰撞 |
| `auto_route_pcb` | 在完整已知、双层、无现有铜线的目标板调用官方原生自动布线，不移除旧铜线；结果必须经过实际回读、独立检查、原生 DRC 与保存重载 |
| `verify_pcb_geometry` | 从当前真实 PCB 检查完整物理脚图、直线铜线、实际过孔、最小线宽、间距和连通；不将原生布通计数当作验收 |
| `auto_design_simple_board` | EDA 技能的基础板执行器：匹配真实器件、绘制原理图、原生导入及续接、布局、布线、原生 DRC、保存重载和导出。默认 `apply=false`，执行须 `apply=true`；原生窗口未应用时返回 `awaiting-native-import`，按用户选择确认后续接。现场验收状态见 `NATIVE_ACCEPTANCE.md` |
| `plan_from_description` | 中文/英文描述 → LED、分压或 RC 低通意图；检查显式参数和电气边界；不写 EDA |
| `draw_circuit_from_description` | 绑定真实库器件与物理脚号后，在独立空白单页原理图放置、连线，核对完整网表、原生检查、保存重载；不覆盖已有电路 |
| `verify_circuit_graph` | 任意拓扑的完整物理脚网表对账，发现多/少器件、错误网名、短路、断网和接错脚 |
| `route_pcb_from_description` | 从当前真实封装焊盘求解小板 TOP 布线；默认 `apply=false`。执行要求无既有铜线且未知铜/禁布区均已观测为空；校验实际铜线与原生 DRC、保存重载 |

对话理解和技能调度由 Codex 等宿主模型完成；确定性解析器只覆盖上述三种拓扑。复杂电源、MCU 板由宿主使用结构化设计意图和底层工具处理，固件/报告按需选择宿主实际可用技能。可规划不等于已有自动执行器或已通过现场验收。器件 UUID、引脚映射、数值事实必须经真实库与资料核对。

0.3.2 的整板入口自动匹配 1k/1.1k/10k/18k 电阻、10nF C0G 电容、KT-0805R LED 和双针 XH 接口；每次按精确 MPN 重新搜索并核对库数值、公差与封装关联，不依赖过期 UUID。板框限 30–60 × 20–60mm 双层，显式输入电压不超过 5.25V，默认 0.3mm 走线、0.254mm 铜间距、0.5mm 铜到板边。上述范围内也可能因几何或原生检查失败而停止，不能把失败结果当完成。

示例：`3.3V信号，1.6kHz RC低通，R为10kohm，C为10nF，30x20mm双层板`。可运行 `node scripts/run-simple-board.mjs rc_lowpass plan` 先验证真实库，再用 `apply` 执行；脚本保存请求和操作日志，已有回执时拒绝盲目重跑。`resumeBoardName` 只供读取失败日志、明确核对当前状态后的恢复。当前工程内新建独立 Board，不覆盖原有板；工程导出包含该工程的其他 Board。

`sync_pcb_netlist` 从同一 Board 的真实原理图读取 Protel2，在完整物理引脚网络匹配后调用官方 PCB 网表更新，核对器件身份与坐标；4.1.78 中实测不能据此解除原生 Netlist Error，不能替代原生导入。`add_pcb_component` 保留实际原理图 uniqueId 并逐脚赋网。`export_artifact kind=canvas` 导出真实原生画布。桌面 4.1.78 中 `importChanges(force=true)` 未自动完成导入；不能用返回 true 代替落板证据。按当前用户选择，由用户点击“应用修改”，智能体确认真实封装出现后提交 continuation。单独的无界面 MCP 调用不处理 GUI。网表读取只开放实测可用的 Protel2。

示例描述：`5V供电，LED指示灯，电流上限5mA，30x20mm双层板`。先规划任务、加载选型计算技能，再选用基础整板执行器；需要分步控制时调用 `plan_from_description`，搜索真实器件并提供 `bindings`（每个 ref 对应 device、pinMap、datasheet；电阻/电容还要提供 valueEvidence）。缺失参数、错误数值或非空目标会停止绘图。整板入口可在当前工程内新建 Board；不自动创建项目或点击原生导入对话框。

公开的实际输出见 [NE555](docs/examples/ne555/README.md) 和 [RC 低通](docs/examples/rc-lowpass/README.md)。LED 与 RC 的现场检查已有通过记录；分压板仍有原生网表一致性问题，不作为通过案例。详见 [NATIVE_ACCEPTANCE.md](NATIVE_ACCEPTANCE.md)。旧 `natural-language-examples` 使用示意焊盘，是离线候选，不是制造输出。

运行 `node scripts/demo-orchestrator.mjs` 可复现一般需求任务规划、五份实际技能加载及 RC 电气计算调用，原始 MCP 回执在 `deliverables/orchestration/mcp-demo.json`。该脚本不调用 EDA 写入，也不声称 MCU 案例已经完成设计。

完整现场示例：`node scripts/skill-board-example.mjs start` 在当前工程中新建独立 RC 示例板，保留规划、实际技能加载、计算、预检及绘图回执。原生导入按用户选择确认后，用 `node scripts/skill-board-example.mjs continue` 续接布局、布线和验收；已有运行记录时拒绝重新 start。运行 `python scripts/package-skill-example.py` 生成 `deliverables/skill-orchestration-example/index.html` 和示例 ZIP，页面显示当前实际状态，等待导入或检查失败不会被标为完成。此脚本记录宿主选定的具体交接顺序，不能代替宿主模型的一般决策。

让 AI 按 `skills/circuitpilot/SKILL.md` 工作，例如：“先读取当前工程和器件，不做修改”或“设计一个5V供电的LED电路，先计算和核对器件，再绘图”。

工具包括读取工程、搜索器件、放置/移动/删除器件、读取引脚、连线、网络检查、PCB读取与写入、原生检查、保存重载和导出。以客户端实际工具列表为准。`place_footprint` 移动已有封装；导入PCB可能需要在原生窗口点击应用变更。

写操作必须绑定当前文档UUID和稳定 operationId。超时后先回读，不能盲目重试。需要先核对真实器件与参数；工具成功和原生检查通过都不等于硬件性能达标。

## 验证与打包

```powershell
npm.cmd test
npm.cmd run test:python
npm.cmd run example:led
npm.cmd run example:boost
npm.cmd run package:release
```

`example:boost` 根据 `examples/boost-course-input.json` 生成 5V→12V、0.5A 课程案例的离线首轮方案与报告；它检查关键参数和短路隔离要求，但结果标为 `planned-unverified`。这不是已通过硬件验收的电源设计。也可用 `python -m circuitpilot boost` 从标准输入传入 JSON（将 `engine` 加入 `PYTHONPATH`）。

MCP 工具 `plan_boost_circuit` 接受相同的设计参数并返回离线方案。`engine/circuitpilot/boost_control.py` 提供可测试的 CC/CV 控制参考模型；它没有 STM32 外设驱动，不能代替固件或实物验证。

MCP 工具 `audit_boost_netlist` 从当前嘉立创原理图读取 Protel2 网表，按 J1/F1/L1/D1/R1/J2/U3 的物理脚号检查输出端是否绕过隔离器件，以及采样电阻接线。运行方式：`node scripts/mcp-call.mjs audit_boost_netlist`。`blocked` 表示已发现阻断问题；`review-required` 仍需核对新器件的引脚、额定值与保护动作。

构建生成扩展；示例计算生成 `reports/led-*`；发布命令生成 `artifacts/CircuitPilot-0.3.3-source.zip` 及 SHA256。压缩包使用明确的文件清单，不包含 node_modules、运行配置和实验工程。解压后重新运行安装、构建和测试即可验证软件；真实EDA验收需要本机EDA和扩展配合，不属于离线测试。

Python 也可通过 `CIRCUITPILOT_PYTHON` 指定可执行文件。

## 常见问题

- EADDRINUSE：48123已被占用，先确认原Bridge是否仍运行，不要重复启动。
- 已连接但读不到器件：打开并激活正确的原理图或PCB页面。
- 新扩展没生效：重新导入并连接；协议有更新时也需要重启Bridge。
- 网表超时：当前默认使用实测可用的Protel2；先检查原生调用状态。
- 图纸尺寸更新报错：4.1.78可能已改变实际宽高，但Size名称仍为旧值；必须回读并检查，不要直接重试。

当前能力见 [STATUS.md](STATUS.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)，资料与独立实现说明见 [SOURCES.md](SOURCES.md)。第三方许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

0.3.3 完整回归：**69 项 TypeScript、45 项 Python** 通过。公开示例的文件哈希与观测几何可用 `python scripts/check-public-examples.py` 离线复核；它不重新执行 EDA，也不替代原生 DRC 或硬件实测。
