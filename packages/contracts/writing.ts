import {createHash} from 'node:crypto';
export function documentStamp(a:{title:string;summary:string|null;contentJson:string|null}){return createHash('sha256').update(JSON.stringify([a.title,a.summary,a.contentJson])).digest('hex');}
export function draftDocument(markdown:string){
 const paragraph=(text:string)=>({type:'paragraph',content:text.split('\n').flatMap((line,i)=>[...(i?[{type:'hardBreak'}]:[]),...(line?[{type:'text',text:line}]:[])])});
 const content=markdown.replace(/\r\n/g,'\n').split(/\n\s*\n/).filter(p=>p.trim()).map(p=>{
   const lines=p.trim().split('\n');const h=p.match(/^(#{1,3})\s+([^\n]+)$/);if(h)return {type:'heading',attrs:{level:h[1].length},content:[{type:'text',text:h[2]}]};
   if(lines.every(l=>/^[-*]\s+/.test(l)))return {type:'bulletList',content:lines.map(l=>({type:'listItem',content:[paragraph(l.replace(/^[-*]\s+/,''))]}))};
   if(lines.every(l=>/^\d+[.)]\s+/.test(l)))return {type:'orderedList',attrs:{start:1},content:lines.map(l=>({type:'listItem',content:[paragraph(l.replace(/^\d+[.)]\s+/,''))]}))};return paragraph(p.trim());
 });
 return JSON.stringify({type:'doc',content});
}
