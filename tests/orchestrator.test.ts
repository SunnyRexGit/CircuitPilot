import test from 'node:test';
import assert from 'node:assert/strict';
import {planBoardWorkflow,loadBoardSkill} from '../src/mcp/orchestrator.js';
test('general MCU task plans specialist handoffs without forcing a passive template',()=>{
 const p=planBoardWorkflow({description:'STM32 温度采集板，OLED显示，通过串口输出数据',requirements:{firmware:true,report:true}});
 assert.equal(p.status,'planned');assert.equal(p.executionCompleted,false);assert.equal(p.readyForDependentWrites,false);
 assert(p.tasks.some(t=>t.id==='firmware'));assert(p.tasks.some(t=>t.id==='report'));
 assert.equal(p.tasks.find(t=>t.id==='schematic')?.skill,'circuitpilot-eda');
 assert(p.tasks.find(t=>t.id==='pcb-review')?.acceptance.some(x=>x.includes('DRC')));
 const seen=new Set<string>();for(const t of p.tasks){assert(t.dependsOn.every(x=>seen.has(x)));seen.add(t.id);}
});
test('skills are actual files and an arbitrary path cannot be dispatched',()=>{
 const s=loadBoardSkill('circuitpilot-planning');assert(s.instructions.includes('plan_board_workflow'));assert.equal(s.executionCompleted,false);
 assert.throws(()=>loadBoardSkill('../../runtime/local.json'));
});
test('explicit requirements unlock planning without inventing execution evidence or UI authorization',()=>{
 const p=planBoardWorkflow({description:'RC滤波板',requirements:{supply:'3.3V',interfaces:['输入','输出'],board:{widthMm:30,heightMm:20,layers:2}}});
 assert(p.readyForDependentWrites);assert.equal(p.executionCompleted,false);assert(p.tasks.find(t=>t.id==='native-import')?.objective.includes('用户点击'));
});
