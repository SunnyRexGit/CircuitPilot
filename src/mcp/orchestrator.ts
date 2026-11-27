import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {PilotError} from '../shared/protocol.js';

const root=fileURLToPath(new URL('../../',import.meta.url));
const registry={
 'circuitpilot-planning':{path:resolve(root,'skills/circuitpilot-planning/SKILL.md'),purpose:'需求结构化、任务拆解及技能选择'},
 'circuitpilot-electrical':{path:resolve(root,'skills/circuitpilot-electrical/SKILL.md'),purpose:'电气计算、真实器件和完整物理脚设计意图'},
 'circuitpilot-eda':{path:resolve(root,'skills/circuitpilot-eda/SKILL.md'),purpose:'嘉立创绘图、PCB、原生检查和持久化执行'},
 'circuitpilot-review':{path:resolve(root,'skills/circuitpilot-review/SKILL.md'),purpose:'独立核对输出、定位失败并决定回退阶段'},
 'easyeda-agent':{path:resolve(process.env.CIRCUITPILOT_HOST_SKILLS??resolve(homedir(),'.codex/skills'),'easyeda-agent/SKILL.md'),purpose:'宿主已安装的 EDA 专业技能；读取当前规则及适用参考，不启动第二套连接器争用同一窗口'},
} as const;
export const boardWorkflowSchema=z.object({
 description:z.string().trim().min(1).max(8000),
 requirements:z.object({
  supply:z.string().min(1).optional(),interfaces:z.array(z.string().min(1)).optional(),
  board:z.object({widthMm:z.number().positive(),heightMm:z.number().positive(),layers:z.number().int().positive()}).optional(),
  firmware:z.boolean().default(false),report:z.boolean().default(false),
 }).strict().default({firmware:false,report:false}),
 assumptions:z.array(z.string().min(1)).default([]),
 nativeImport:z.enum(['manual','authorized-host-ui']).default('manual'),
}).strict();
export function listBoardSkills(){return Object.entries(registry).map(([id,v])=>({id,...v,available:existsSync(v.path)}));}
export function loadBoardSkill(skillId:string){
 if(!Object.hasOwn(registry,skillId))throw new PilotError('UNKNOWN_SKILL','Only locally registered skills can be loaded');
 const entry=registry[skillId as keyof typeof registry];
 if(!existsSync(entry.path))throw new PilotError('SKILL_NOT_INSTALLED','Required skill is missing; do not pretend to invoke it',entry);
 return {skillId,...entry,instructions:readFileSync(entry.path,'utf8'),instructionsLoaded:true,executionCompleted:false,
  contract:'The host model reads these instructions and invokes their actual tools. Loading text is not execution or acceptance. Preserve the user goal, authorization and current EDA context.'};
}
export function planBoardWorkflow(value:unknown){
 const input=boardWorkflowSchema.parse(value),r=input.requirements;
 const unresolved=[...(!r.supply?['供电范围及最大电压']:[]),...(!r.interfaces?['接口、功能及负载约束']:[]),...(!r.board?['板尺寸和层数']:[])];
 type Task={id:string;dependsOn:string[];skill:string;objective:string;acceptance:string[];onFailure:string;status:'planned';tools?:string[]};
 const tasks:Task[]=[];
 const add=(id:string,dependsOn:string[],skill:string,objective:string,acceptance:string[],onFailure:string,tools?:string[])=>tasks.push({id,dependsOn:[...dependsOn],skill,objective,acceptance,onFailure,status:'planned',...(tools?{tools}:{})});
 add('requirements',[],'circuitpilot-planning','把用户需求区分为明确要求、假设和未决项；保持原始描述', ['DesignSpec；重要未决项已解决后才允许依赖写入'],'仅澄清影响设计的缺失条件；继续不依赖它的研究');
 add('skill-discovery',['requirements'],'circuitpilot-planning','按能力和可用性选择专业技能，读取实际 SKILL.md',['所选技能实际存在；输入输出和现场适配已确认'],'缺失技能标记 unavailable，不能编造调用');
 add('eda-context',['skill-discovery'],'easyeda-agent','确认现有连接器、工程、文档和原有设计；选择隔离目标',['真实 UUID 和初始快照；不会覆盖用户原板'],'修复工具或连接，停止依赖写入',['get_connector_info','get_project_info']);
 add('electrical',['requirements','skill-discovery'],'circuitpilot-electrical','计算电气参数，核对真实器件、封装和全部物理脚；生成目标网络图',['资料来源；计算范围；精确器件身份；完整 pin graph'],'返回需求或选型阶段，不能把复杂需求硬套进基础模板',['plan_from_description','search_devices','get_device_details']);
 add('schematic',['eda-context','electrical'],'circuitpilot-eda','依据完整设计意图绘制原理图',['实际放置与逐脚连线；保存原始回执'],'读取部分结果，修复同一任务目标，不盲目重建',['draw_circuit_from_description','place_component','get_component_pins','connect_pins']);
 add('schematic-review',['schematic'],'circuitpilot-review','独立对账原理图网络、原生检查及保存重载',['完整网表一致；原生检查通过；saved=true；回读匹配'],'接线错误回 schematic；数值错误回 electrical',['verify_circuit_graph','run_design_checks','reload_and_verify']);
 add('native-import',['schematic-review'],'circuitpilot-eda',input.nativeImport==='manual'?'请求原生导入后由用户点击应用修改，保存续接参数':'由已明确获授权的宿主 UI 技能处理指定导入窗口',['真实封装已出现；uniqueId、物理脚及网名全部匹配'],'返回 awaiting-native-import；不把 API accepted 当作完成',['import_schematic_to_pcb','get_pcb_info']);
 add('layout',['native-import'],'circuitpilot-eda','根据实际封装、功能关系和机械约束布局',['真实几何；装配包络和文字；两轮检查含保存重载'],'修改布局并重新检查；保留失败候选',['get_pcb_info','place_footprint']);
 add('routing',['layout'],'circuitpilot-eda','根据真实焊盘、原生规则和完整障碍清单布线',['实际铜线；未支持几何明确阻断'],'布局挡路回 layout；未知结果先回读',['route_pcb_from_description','create_track']);
 add('pcb-review',['routing'],'circuitpilot-review','核对实际铜线连通、间距、原生 DRC 与保存重载',['完整 pad graph 和独立几何通过；原生 DRC 通过；saved=true；新回读匹配'],'不能关闭错误规则或把检查失败改写为通过',['get_pcb_info','run_design_checks','reload_and_verify']);
 if(r.firmware)add('firmware',['electrical'],'circuitpilot-planning','选择当前宿主实际可用的嵌入式开发技能；实现并验证控制或通信',['引脚分配一致；编译和适用测试；实测状态明确'],'没有匹配技能时记录缺口，不能假设固件已实现');
 const finalDependencies=['pcb-review',...(r.firmware?['firmware']:[])];
 if(r.report){add('report',finalDependencies,'circuitpilot-planning','按交付格式选择宿主 documents/pdf 等实际可用技能',['报告数据与实际证据一致；文件可读'],'不能用报告代替电路验收');finalDependencies.push('report');}
 add('delivery',finalDependencies,'circuitpilot-review','导出原生工程、Gerber、BOM、图面及验收记录',['实际文件、哈希、逐项结果和未覆盖项；不将软件检查称为硬件实测'],'缺失项保持 incomplete，不以示意图替代原生输出',['export_artifact']);
 return {schemaVersion:'1.0',status:'planned',workflowId:createHash('sha256').update(JSON.stringify(input)).digest('hex'),
  goal:input.description,requirements:r,assumptions:input.assumptions,unresolved,tasks,skills:listBoardSkills(),
  readyForDependentWrites:unresolved.length===0,executionCompleted:false,
  architecture:'Host LLM plans and schedules registered skills; skills invoke typed tools; actual outputs drive review and replanning. A plan or skill load is not execution.',
  simpleExecutor:{tool:'auto_design_simple_board',role:'Optional bounded implementation used by the EDA skill; never the general task planner'},
  next:{taskId:'requirements',tool:'load_board_skill',arguments:{skillId:'circuitpilot-planning'}},
 };
}
