import {EditorialContentEditor} from './EditorialContentEditor';
import React,{useEffect,useState} from 'react';
import {Modal} from './ui';
import {WechatSettings} from './WechatSettings';
import {PUBLICATION_THEMES,publicationTheme,type PublicationTheme,type PublicationPreview,type PublicationResult} from '../../../../packages/contracts/publication';

export function PublicationModal({articleId,onClose}:{articleId:string;onClose:()=>void}){
 const [theme,setTheme]=useState<PublicationTheme>('minimal-editorial-v1');
 const [json,setJson]=useState(''),[stale,setStale]=useState(false),[preview,setPreview]=useState<PublicationPreview|null>(null),[width,setWidth]=useState(375),[busy,setBusy]=useState(''),[error,setError]=useState(''),[checked,setChecked]=useState(false),[result,setResult]=useState<PublicationResult|null>(null);
 const load=async(fromCurrent=false)=>{try{const s=await window.studio.publicationGet(articleId,fromCurrent);setJson(s.json);if(!fromCurrent)setTheme(publicationTheme(s.theme));setStale(s.stale);setPreview(null);setChecked(false);setResult(null);}catch(e){setError(String(e));}};
 useEffect(()=>{void load();},[articleId]);
 let data:Record<string,any>={};try{const parsed=JSON.parse(json);const valid=(v:any):boolean=>{if(!v||typeof v!=='object')return true;return Object.entries(v).every(([k,item])=>{if(['title_lines','intro','sections','blocks','items','paragraphs'].includes(k)&&!Array.isArray(item))return false;return Array.isArray(item)?item.every(child=>child!==null&&valid(child)):valid(item);});};if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&valid(parsed))data=parsed;}catch{}
 const update=(next:Record<string,any>)=>{setJson(JSON.stringify(next,null,2));setPreview(null);setChecked(false);setResult(null);};
 const render=async(sample=false)=>{setBusy('正在本地生成…');setError('');setResult(null);setChecked(false);try{const generated=sample?await window.studio.publicationExample(theme):await window.studio.publicationPrepare(articleId,json,theme);setPreview(generated);if(!sample){setJson(generated.json);setStale(false);}}catch(e){setError(String(e));}finally{setBusy('');}};
 const push=async(retry=false)=>{if(!preview||preview.sample)return;setBusy('正在推送公众号草稿…');setError('');try{setResult(await window.studio.publicationPush(preview.jobId,retry));}catch(e){setError(String(e));}finally{setBusy('');}};
 return <Modal title="公众号排版与草稿推送" onClose={()=>{if(!busy)onClose();}}><div className="publication-suite">
   <div className="publication-toolbar"><label>排版主题 <select aria-label="排版主题" value={theme} disabled={!!busy} onChange={e=>{setTheme(publicationTheme(e.target.value));setPreview(null);setChecked(false);setResult(null);setError('');}}>{PUBLICATION_THEMES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><button className="ghost" disabled={!!busy} onClick={()=>void load(true)}>从当前正文生成</button><button className="ghost" disabled={!!busy} onClick={()=>void render(true)}>对照套件示例</button><button className="ghost" disabled={!!busy} onClick={async()=>{try{const value=await window.studio.publicationImport();if(value){JSON.parse(value);setJson(value);setPreview(null);setResult(null);setChecked(false);setStale(false);}}catch(e){setError(String(e));}}}>导入文章 JSON</button><button className="primary" disabled={!!busy||!json} onClick={()=>void render()}>生成封面并预览</button></div>
   <p className="muted">发布稿独立保存。正文修改后，可从当前正文重新生成；事实卡片、步骤、编号清单等结构可在下方章节内容中调整。生成与预览只在本地进行。</p>
   <div className="publication-messages">{stale&&<p className="notice">正文已更新，当前显示上次保存的发布稿，请从当前正文重新生成或核对后生成新预览。</p>}
   {busy&&<p role="status">{busy}</p>}{error&&<div role="alert" className="error">{error}</div>}
   </div><div className="publication-columns"><div className="publication-fields">
     <label htmlFor="publication-title">草稿标题</label><input id="publication-title" type="text" value={data.title??''} onChange={e=>update({...data,title:e.target.value})}/>
     <label htmlFor="publication-title-lines">正文封面标题（最多三行）</label><textarea id="publication-title-lines" rows={3} value={(data.title_lines??[]).join('\n')} onChange={e=>update({...data,title_lines:e.target.value.split('\n')})}/>
     <label htmlFor="publication-kicker">顶部栏目短标签</label><input id="publication-kicker" type="text" value={data.kicker??''} onChange={e=>update({...data,kicker:e.target.value})}/>
     <label htmlFor="publication-deck">副标题</label><input id="publication-deck" type="text" value={data.deck??''} onChange={e=>update({...data,deck:e.target.value})}/>
     <label htmlFor="publication-digest">微信草稿摘要（最多120字）</label><textarea id="publication-digest" value={data.digest??''} onChange={e=>update({...data,digest:e.target.value})}/>
     <label htmlFor="publication-cover-lines">900×384封面标题（最多三行）</label><textarea id="publication-cover-lines" rows={3} value={(data.cover?.title_lines??[]).join('\n')} onChange={e=>update({...data,cover:{...data.cover,title_lines:e.target.value.split('\n')}})}/>
     <label htmlFor="publication-cover-subtitle">封面副标题</label><input id="publication-cover-subtitle" type="text" value={data.cover?.subtitle??''} onChange={e=>update({...data,cover:{...data.cover,subtitle:e.target.value}})}/>
     <details><summary>章节内容与卡片</summary><EditorialContentEditor data={data} onChange={update}/></details>
     <details><summary>高级结构编辑</summary><p className="hint">支持 paragraph、quote、callout、subhead、facts、numbered、list、checklist、stat、steps、image。导入套件JSON可保留全部结构。</p><textarea aria-label="发布稿结构 JSON" className="publication-json" value={json} onChange={e=>{setJson(e.target.value);setPreview(null);setChecked(false);}}/><button className="ghost" disabled={!!busy} onClick={async()=>{try{const src=await window.studio.publicationImage();if(src){const next=JSON.parse(json);if(!Array.isArray(next.sections)||!next.sections.length)next.sections=[{title:'图片',blocks:[]}];next.sections[next.sections.length-1].blocks.push({type:'image',src,alt:'',caption:''});update(next);}}catch(e){setError(String(e));}}}>追加正文图片</button></details>
     <details><summary>公众号连接配置</summary><WechatSettings/></details>
   </div><div className="publication-preview">
     {preview?<><div className="publication-toolbar"><span className="tag">{preview.sample?'套件示例 · 仅对照':'当前发布稿'}</span>{[320,375,677].map(w=><button className="ghost" key={w} onClick={()=>setWidth(w)}>{w}px</button>)}</div><div className="publication-frame"><iframe title="发布稿预览" sandbox="" src={preview.url} style={{width,maxWidth:'100%',height:560,border:0}}/></div><p className="hint">配套封面 · 900×384</p><img className="publication-cover" src={preview.cover} alt="发布稿配套封面"/>{preview.warnings.map(w=><p key={w} className="notice">{w}</p>)}</>:<div className="empty-card"><p>先对照套件示例，或生成当前文章预览。</p></div>}
   </div></div>
   <div className="publication-footer">
    <p className="publication-next-step">{!preview?'第1步：点击“生成封面并预览”，之后核对并推送。':preview.sample?'当前是参考示例；点击“生成封面并预览”切换到你的发布稿。':'第2步：核对正文和封面，勾选确认后点击“推送到草稿箱”。'}</p>
    <button className="ghost" disabled={!!busy||!preview||preview.sample} onClick={()=>preview&&window.studio.publicationCopy(preview.jobId).catch(e=>setError(String(e)))}>复制发布稿排版</button>
    <label className="checkline"><input type="checkbox" checked={checked} disabled={!!busy||!preview||preview.sample} onChange={e=>setChecked(e.target.checked)}/>已核对标题、正文和封面</label>
    <button className="primary publication-push" disabled={!preview||preview.sample||!checked||!!busy||!!result} onClick={()=>void push()}>推送到草稿箱</button>
    {error.includes('核对')&&<button className="ghost" disabled={!!busy||!checked} onClick={()=>{if(window.confirm('已在公众号后台核对，确认上次没有创建草稿？继续将重新提交。'))void push(true);}}>核对后台后重试</button>}
    {result&&<p role="status">{result.alreadyCreated?'此发布稿已经推送过':'草稿已创建'}，草稿ID：{result.mediaId}。请到公众号后台检查并手动发表。</p>}
    <button className="ghost" disabled={!!busy} onClick={onClose}>关闭发布套件</button>
   </div>
 </div></Modal>;
}
