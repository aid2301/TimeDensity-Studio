import type {Timezone} from './index';
const MINUTE=60000, DAY=86400000;
// The two supported zones have no DST in the scheduling period (2000–2099).
function offset(zone:Timezone):number {if(zone==='UTC')return 0;if(zone==='Asia/Shanghai')return 480;throw new Error('不支持的时区');}
export function localInput(instant:string|Date,zone:Timezone):string {
  const d=new Date(new Date(instant).getTime()+offset(zone)*MINUTE);
  if(!Number.isFinite(d.getTime()))throw new Error('时间无效');return d.toISOString().slice(0,16);
}
export function dayKey(instant:string|Date,zone:Timezone):string {return localInput(instant,zone).slice(0,10);}
export function localToUtc(input:string,zone:Timezone):string {
  if(!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input))throw new Error('请输入 2000–2099 年内有效日期与时间');
  const date=new Date(input+':00.000Z');
  if(!Number.isFinite(date.getTime()) || date.toISOString().slice(0,16)!==input)throw new Error('日期或时间不存在');
  return new Date(date.getTime()-offset(zone)*MINUTE).toISOString();
}
export function addDays(key:string,days:number):string {return new Date(new Date(key+'T00:00:00Z').getTime()+days*DAY).toISOString().slice(0,10);}
export function weekKeys(instant:Date,zone:Timezone):string[] {
  const key=dayKey(instant,zone),weekday=new Date(key+'T00:00:00Z').getUTCDay();
  const monday=addDays(key,-((weekday+6)%7));return Array.from({length:7},(_,i)=>addDays(monday,i));
}
export function weekBounds(instant:Date,zone:Timezone):[Date,Date] {
  const start=weekKeys(instant,zone)[0];return [new Date(localToUtc(start+'T00:00',zone)),new Date(localToUtc(addDays(start,7)+'T00:00',zone))];
}
export function nextPublication(instant:Date,occupied:readonly string[]=[]):string {
  const used=new Set(occupied.map(s=>new Date(s).toISOString()));const first=dayKey(instant,'Asia/Shanghai');
  for(let i=0;i<3660;i++) {const day=addDays(first,i);const dow=new Date(day+'T00:00:00Z').getUTCDay();if(![0,2,4].includes(dow))continue;
    const time=localToUtc(day+'T20:30','Asia/Shanghai');if(new Date(time)>instant&&!used.has(time))return time;}
  throw new Error('未来默认发布时段已排满，请手工安排日期');
}
