import {articleLayout,type ArticleLayoutId} from '../../../packages/contracts/layouts';
interface Store {prepare(sql:string):{get(...args:unknown[]):unknown;run(...args:unknown[]):unknown}}
export class LayoutRepository {
 constructor(private db:Store){}
 get(id:string):ArticleLayoutId{const r=this.db.prepare('SELECT value_json FROM app_preferences WHERE key=?').get('article.layout.'+id) as {value_json:string}|undefined;if(!r)return 'minimal-editorial-v1';const value=JSON.parse(r.value_json);return ['minimal','collage','natural','case-study','festival'].includes(value)?'minimal-editorial-v1':articleLayout(value).id;}
 set(id:string,value:unknown){const selected=articleLayout(value).id;this.db.prepare('INSERT INTO app_preferences (key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run('article.layout.'+id,JSON.stringify(selected),new Date().toISOString());return selected;}
}