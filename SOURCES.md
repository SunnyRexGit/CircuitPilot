# 资料与独立实现

自研协议、Bridge、Connector、Python计算和规划、Skill独立编写，未Fork或复制easyeda-agent业务源码，未调用其CLI。

- 嘉立创官方API：https://prodocs.lceda.cn/en/api/reference/
- 官方扩展规范：https://github.com/easyeda/easyeda-api-sdk
- 官方API/桥接参考：https://github.com/easyeda/easyeda-api-skill 、https://github.com/easyeda/eext-run-api-gateway
- 架构背景参考：https://github.com/zhoushoujianwork/easyeda-agent
- MCP协议和SDK：https://modelcontextprotocol.io/ 、https://github.com/modelcontextprotocol/typescript-sdk
- 未集成的布线候选：https://github.com/freerouting/freerouting

LED事实档案保留来源、页码和适用条件，见engine/circuitpilot/data。主要依据为Vishay电阻规格、KENTO KT-0805R资料和JST XH规格。档案只保存简短事实摘要，原厂资料版权归原作者。

通用SDK和第三方依赖不属于本项目原创；锁定版本见package-lock.json，许可证见THIRD_PARTY_NOTICES.md和LICENSE。首次安装需要联网；本项目不重新分发数据手册全文。

NE555 实例依据 [TI xx555 数据手册](https://www.ti.com/lit/ds/symlink/ne555.pdf) 的 PDIP8 引脚、非稳态连接、RC 时序与去耦建议。示例波形为理想稳态 RC 分析计算，未称为 SPICE 或实测。原生双层布线依据 [嘉立创 autoRouting API](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.autorouting.html) 和锁定的官方类型；该接口属于 beta，现场返回值不替代验收。
