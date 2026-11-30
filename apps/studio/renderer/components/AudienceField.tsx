import React,{useState} from 'react';
import {DEFAULT_POSITIONING} from '../../../../packages/contracts/positioning';
export const AUDIENCES=[
  {id:'general',label:'AI 探索与实测',value:DEFAULT_POSITIONING.audience,brief:'模型与工具对比、能力与局限、小实验和可复现的 AI 工作流'},
  {id:'office',label:'办公提效',value:'希望了解 AI 如何辅助办公、如何验证输出的职场人',brief:'用办公案例检验 AI 的适用条件、输出质量和人工复核成本'},
  {id:'beginner',label:'AI零基础',value:'没有技术背景，希望从日常小任务开始学习使用AI的初学者',brief:'无需编程的AI基础操作、入门误区和可验证的小练习，解释术语'},
  {id:'career',label:'职场起步',value:'刚进入职场，希望提升工作沟通、汇报和任务管理能力的新人',brief:'工作沟通、任务安排和汇报表达，避免空泛的职场鸡汤'},
  {id:'creator',label:'内容创作',value:'刚开始经营公众号或自媒体，希望改善选题、写作和素材整理的内容创作者',brief:'选题、写作、素材整理与内容复盘，不承诺流量或收益'},
] as const;
export const DEFAULT_AUDIENCE=DEFAULT_POSITIONING.audience;
export function audienceBrief(value:string){return AUDIENCES.find(a=>a.value===value)?.brief ?? '围绕该读者的具体需求，提供实用且可验证的内容';}
export function AudienceField({value,onChange,id,disabled=false}:{value:string;onChange:(v:string)=>void;id:string;disabled?:boolean}){
  const [selected,setSelected]=useState<string>(()=>AUDIENCES.find(a=>a.value===value)?.id ?? 'custom');
  return <><label htmlFor={id}>目标读者</label><select className="field" id={id} value={selected} disabled={disabled} onChange={e=>{const next=e.target.value;setSelected(next);if(next!=='custom')onChange(AUDIENCES.find(a=>a.id===next)!.value);}}>{AUDIENCES.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}<option value="custom">自定义</option></select>
    {selected==='custom' ? <><label htmlFor={id+'-custom'}>自定义读者描述</label><input id={id+'-custom'} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)} placeholder="描述读者及其具体需求" /></> : <p className="hint">{value}</p>}</>;
}
