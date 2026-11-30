import React, {useState} from 'react';
import type {Article} from '../../../../packages/contracts';
import {Modal, STATUS_LABELS, formatDate} from './ui';
import {useTimezone} from '../timezone';

export function ArticleManager({articles,onClose,onOpen,onChanged}:{articles:Article[];onClose:()=>void;onOpen:(a:Article)=>void;onChanged:(id:string,deleted?:boolean)=>Promise<void>}) {
  const timezone=useTimezone();
  const [search,setSearch]=useState(''),[status,setStatus]=useState('all'),[category,setCategory]=useState('all');
  const [editing,setEditing]=useState<Article|null>(null),[categoryName,setCategoryName]=useState('');
  const [deleting,setDeleting]=useState<Article|null>(null),[confirmation,setConfirmation]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const categories=Array.from(new Set(articles.map(a=>a.category).filter((v):v is string=>!!v))).sort();
  const filtered=articles.filter(a=>(!search.trim()||(a.title+' '+(a.summary??'')).toLowerCase().includes(search.trim().toLowerCase()))&&(status==='all'||a.status===status)&&(category==='all'||(category==='none'?!a.category:a.category===category.slice(4))));
  const mutate=async(id:string,action:()=>Promise<unknown>,deleted=false)=>{
    setBusy(true);setError('');try{await action();await onChanged(id,deleted);setEditing(null);setDeleting(null);}catch(e){setError(String(e));}finally{setBusy(false);}
  };
  return <Modal title="文章管理" onClose={()=>{if(!busy)onClose();}}>
    <div className="article-manager">
      <div className="manager-overview">{[['全部',articles.length],['创作中',articles.filter(a=>['draft','outline','writing','review'].includes(a.status)).length],['待发布',articles.filter(a=>a.status==='ready').length],['已发布',articles.filter(a=>a.status==='published').length],['已归档',articles.filter(a=>a.status==='archived').length]].map(([label,count])=><div key={label}><b>{count}</b><span>{label}</span></div>)}</div>
      <div className="toolbar manager-filters"><input aria-label="搜索文章" type="text" placeholder="搜索标题或摘要" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="筛选文章状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">全部状态</option>{Object.entries(STATUS_LABELS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><select aria-label="筛选文章分类" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">全部分类</option><option value="none">未分类</option>{categories.map(c=><option key={c} value={'cat:'+c}>{c}</option>)}</select></div>
      {error&&<div role="alert" className="error">{error}</div>}
      <div className="manager-table"><table className="list"><thead><tr><th>文章</th><th>分类</th><th>状态</th><th>更新日期</th><th>操作</th></tr></thead><tbody>
        {filtered.length===0&&<tr><td colSpan={5} className="muted">没有符合条件的文章。</td></tr>}
        {filtered.map(a=><tr key={a.id}><td className="manager-title">{a.title}</td><td>{a.category||'未分类'}</td><td>{STATUS_LABELS[a.status]}</td><td>{formatDate(a.updatedAt,timezone)}</td><td><div className="manager-actions"><button className="ghost" disabled={busy} onClick={()=>onOpen(a)}>打开</button><button className="ghost" disabled={busy} onClick={()=>{setEditing(a);setCategoryName(a.category??'');setDeleting(null);}}>分类</button><button className="ghost" disabled={busy} onClick={()=>void mutate(a.id,()=>window.studio.articlesUpdate(a.id,{status:a.status==='archived'?'draft':'archived'}))}>{a.status==='archived'?'取消归档':'归档'}</button><button className="danger" disabled={busy} onClick={()=>{setDeleting(a);setConfirmation('');setEditing(null);}}>删除</button></div></td></tr>)}
      </tbody></table></div>
      <p className="hint">显示 {filtered.length} / {articles.length} 篇。分类可自定义；归档保留文章，可随时取消归档。</p>
      {editing&&<section className="manager-edit"><h4>设置分类 · {editing.title}</h4><label htmlFor="manager-category">输入新分类，或选择已有分类；留空表示未分类</label><input id="manager-category" list="article-categories" type="text" maxLength={40} value={categoryName} onChange={e=>setCategoryName(e.target.value)}/><datalist id="article-categories">{categories.map(c=><option key={c} value={c}/>)}</datalist><div className="actions"><button className="ghost" disabled={busy} onClick={()=>setEditing(null)}>取消</button><button className="primary" disabled={busy} onClick={()=>void mutate(editing.id,()=>window.studio.articlesSetCategory(editing.id,categoryName.trim()||null))}>保存分类</button></div></section>}
      {deleting&&<section className="manager-edit"><h4>删除文章 · {deleting.title}</h4><p className="muted">将删除正文、历史版本、素材关联、AI记录和该文章的运营数据。已上传和导出的本地文件保留。此操作不可撤销。</p><label htmlFor="delete-confirmation">输入文章完整标题确认删除</label><input id="delete-confirmation" type="text" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/><div className="actions"><button className="ghost" disabled={busy} onClick={()=>setDeleting(null)}>取消</button><button className="danger" disabled={busy||confirmation!==deleting.title} onClick={()=>void mutate(deleting.id,()=>window.studio.articlesDelete(deleting.id),true)}>确认删除</button></div></section>}
      <div className="actions"><button className="ghost" disabled={busy} onClick={onClose}>关闭管理</button></div>
    </div>
  </Modal>;
}
