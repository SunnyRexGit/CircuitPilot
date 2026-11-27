---
name: circuitpilot-eda
description: 执行主智能体交付的完整电路设计意图，使用 CircuitPilot typed API 在嘉立创绘图、布局布线、检查及导出。
---

先读取宿主已安装的 `easyeda-agent` 技能和当前操作相关参考，采用其工程判断与回读约束。当前工程由 CircuitPilot 连接时继续使用同一 typed 工具链，不另启 CLI/连接器争用窗口。

输入应包含明确要求、真实器件绑定、完整物理脚图和布局约束。观察工程/文档 UUID 和原始快照，创建隔离目标。新鲜引脚坐标用于接线，真实焊盘用于布局布线；稳定 operationId 绑定观察到的文档。

基础整板入口 `auto_design_simple_board` 是本技能的一个可选实现。返回 awaiting-native-import 时保留 continuation；按用户已选择的方式处理原生窗口，读取真实封装后才续接。用户选择自行点击应用修改时，不自动点击或反复请求同一项操作权限。

分开完成原理图网络核对、原生检查、PCB 实际铜线与规则核对，以及 save→reload→fresh readback。遇到部分成功或状态未知时向主智能体返回原始日志和实际状态，不盲目新建、删线或重复导入。交付给 review 技能后才决定 verified。
