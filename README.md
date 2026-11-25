# CircuitPilot

通过 Codex 等 MCP 客户端操作嘉立创 EDA 专业版的独立开发原型。版本 **0.1.11**，MIT 许可证。

AI 负责理解需求和安排步骤；Skill 规定流程；TypeScript MCP/Bridge/Connector 调用官方 API；Python 负责确定性计算与规划。没有任意 JavaScript 远程执行接口。

## 安装与启动

需要 Node.js ≥22、Python ≥3.10，以及支持扩展的嘉立创 EDA 专业版。主要实测 Windows 11 / EDA 桌面版 4.1.78；其他版本需要另外验证。首次安装依赖需要联网。

在解压后的项目目录，用 PowerShell 运行：

```powershell
npm.cmd ci
npm.cmd run build
node scripts/setup.mjs
node dist/bridge/main.js
```

1. 在 EDA 扩展管理器导入 `artifacts/CircuitPilot-0.1.11.eext`，启用扩展及外部交互权限。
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

让 AI 按 `skills/circuitpilot/SKILL.md` 工作，例如：“先读取当前工程和器件，不做修改”或“设计一个5V供电的LED电路，先计算和核对器件，再绘图”。

工具包括读取工程、搜索器件、放置/移动/删除器件、读取引脚、连线、网络检查、PCB读取与写入、原生检查、保存重载和导出。以客户端实际工具列表为准。`place_footprint` 移动已有封装；导入PCB可能需要在原生窗口点击应用变更。

写操作必须绑定当前文档UUID和稳定 operationId。超时后先回读，不能盲目重试。需要先核对真实器件与参数；工具成功和原生检查通过都不等于硬件性能达标。

## 验证与打包

```powershell
npm.cmd test
npm.cmd run test:python
npm.cmd run example:led
npm.cmd run package:release
```

构建生成扩展；示例计算生成 `reports/led-*`；发布命令生成 `artifacts/CircuitPilot-0.1.11-source.zip` 及 SHA256。压缩包使用明确的文件清单，不包含 node_modules、运行配置和实验工程。解压后重新运行安装、构建和测试即可验证软件；真实EDA验收需要本机EDA和扩展配合，不属于离线测试。

Python 也可通过 `CIRCUITPILOT_PYTHON` 指定可执行文件。

## 常见问题

- EADDRINUSE：48123已被占用，先确认原Bridge是否仍运行，不要重复启动。
- 已连接但读不到器件：打开并激活正确的原理图或PCB页面。
- 新扩展没生效：重新导入并连接；协议有更新时也需要重启Bridge。
- 网表超时：当前默认使用实测可用的Protel2；先检查原生调用状态。
- 图纸尺寸更新报错：4.1.78可能已改变实际宽高，但Size名称仍为旧值；必须回读并检查，不要直接重试。

当前能力见 [STATUS.md](STATUS.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)，资料与独立实现说明见 [SOURCES.md](SOURCES.md)。第三方许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
