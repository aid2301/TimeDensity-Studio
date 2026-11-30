import {DEFAULT_POSITIONING,type Positioning} from '../../../packages/contracts/positioning';
interface Store {prepare(sql:string):{get(...args:unknown[]):unknown;run(...args:unknown[]):unknown}}
export class PositioningRepository {
  constructor(private db:Store){}
  get():Positioning{const row=this.db.prepare("SELECT value_json FROM app_preferences WHERE key='account.positioning'").get() as {value_json:string}|undefined;const positioning=row?this.validate(JSON.parse(row.value_json)):{...DEFAULT_POSITIONING};return positioning.audience==='经常处理文档、周报、表格和重复事务，希望提高效率的职场人'?{...positioning,audience:DEFAULT_POSITIONING.audience}:positioning;}
  private validate(value:unknown):Positioning{const v=value as Positioning;if(!v||typeof v.audience!=='string'||!v.audience.trim()||v.audience.length>500||typeof v.relatedTrends!=='boolean')throw new Error('账号定位参数无效');return {audience:v.audience.trim(),relatedTrends:v.relatedTrends};}
  set(value:unknown){const v=this.validate(value);this.db.prepare('INSERT INTO app_preferences (key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run('account.positioning',JSON.stringify(v),new Date().toISOString());return v;}
}
