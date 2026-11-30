export interface Positioning {audience:string;relatedTrends:boolean}
export const ACCOUNT_THEME = 'AI 工具分享、AI 探讨与实用应用';
export const DEFAULT_POSITIONING:Positioning={audience:'想了解 AI 模型、工具和能力边界，并愿意动手验证的读者',relatedTrends:false};
export function positioningStage(total:number|null){
  if(total===null)return '粉丝量尚未录入，暂按首个100粉丝阶段规划，先从目标读者关心的具体 AI 问题切入。';
  if(total<100)return `当前${total}粉丝，先围绕目标读者试做具体的 AI 选题，积累反馈后再复盘。`;
  return `当前${total}粉丝，已到首次复盘节点：结合连续多篇的关注、收藏、留言判断需求；可小范围试相关热点，只有读者需求或自身优势持续变化时才调整定位。达到100不等于必须换读者。`;
}
