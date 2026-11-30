import {PublicationModal} from '../components/PublicationModal';
import {ArticleManager} from '../components/ArticleManager';
import {localInput,localToUtc} from '../../../../packages/contracts/time';
import {useTimezone} from '../timezone';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import type {AiSuggestion, Article, ArticleVersion, Material, ReviewCheck} from '../../../../packages/contracts';
import {ARTICLE_LAYOUTS,type ArticleLayoutId} from '../../../../packages/contracts/layouts';
import {REVIEW_CHECK_KEYS} from '../../../../packages/contracts';
import {DraftSession} from '../draft-session';
import {ArticleEditor, Modal, STATUS_LABELS, formatDateTime,formatDate, useToast} from '../components/ui';

export function StudioPage({active, focusArticleId, onFocusHandled}: {active: boolean; focusArticleId: string | null; onFocusHandled: () => void}) {
  const timezone=useTimezone();
  const [articles, setArticles] = useState<Article[]>([]);
  const [current, setCurrent] = useState<Article | null>(null);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [wordCount, setWordCount] = useState(0);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [versions, setVersions] = useState<ArticleVersion[]>([]);
  const [reviews, setReviews] = useState<ReviewCheck[]>([]);
  const [pendingAi, setPendingAi] = useState<AiSuggestion[]>([]);
  const [showPublication,setShowPublication]=useState(false);
  const [showManager,setShowManager]=useState(false);
  const [toolbarTarget,setToolbarTarget]=useState<HTMLDivElement|null>(null);
  const [panel, setPanel] = useState<'ai'|'layout'|'materials'|'review'|null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const [publishUrl, setPublishUrl] = useState('');
  const [aiBusy, setAiBusy] = useState('');
  const [layout,setLayout]=useState<ArticleLayoutId>('minimal-editorial-v1');const [layoutHtml,setLayoutHtml]=useState<string|null>(null);const [layoutBusy,setLayoutBusy]=useState(false);const [previewWidth,setPreviewWidth]=useState(375);
  const [writeMode,setWriteMode]=useState<'draft'|'rewrite'|null>(null);
  const [writeBrief,setWriteBrief]=useState('');
  const defaultBrief='目标字数约1000–1500字；面向账号主读者，开头直接说清具体问题，正文用3–5个小标题，包含可跟做步骤、实用清单和简短结尾。语言自然克制，减少套话，不编造亲身经历和成果；缺少证据写【待核实】。只使用我明确提供的事实，末尾说明本篇对读者的实用价值。';
  useEffect(()=>{setShowPublish(false);setPublishAt('');},[timezone]);
  const session = useRef<DraftSession | null>(null);
  const openEpoch=useRef(0);
  const editorRef = useRef<import('@tiptap/react').Editor | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const {show, node} = useToast();
  const loadArticles = useCallback(() => window.studio.articlesList().then(list=>{setArticles(list);if(session.current&&!session.current.dirty&&!list.some(a=>a.id===session.current!.article.id)){session.current=null;setCurrent(null);setMaterials([]);setVersions([]);setReviews([]);}}).catch(e => setError(String(e))), []);
  useEffect(() => { if(active)void loadArticles(); }, [loadArticles,active]);

  const flushSave = useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const draft = session.current;
    if (!draft) return true;
    const ok = await draft.flush();
    if (ok && session.current === draft) {
      setCurrent({...draft.article});
      setWordCount(countFromPlain(draft.article.contentPlain));
      setVersions(await window.studio.articlesVersions(draft.article.id));
      setReviews(await window.studio.reviewsList(draft.article.id));
    }
    return ok;
  }, []);
  const open = useCallback(async (article: Article) => {
    const epoch=++openEpoch.current;
    if (!(await flushSave())||epoch!==openEpoch.current) return;
    try {
      await window.studio.syncEditing(article.id);
      const latest = await window.studio.articlesGet(article.id);
      if(epoch!==openEpoch.current)return;
      session.current = new DraftSession(latest,
        a => window.studio.articlesSaveContent(a.id, a.contentJson!, a.title, a.summary),
        (state, e) => {setSaveState(state); if(e) setError('保存失败：' + String(e));});
      setCurrent({...session.current.article});setLayout(await window.studio.layoutGet(article.id));setLayoutHtml(null); setSaveState('saved'); setError('');
      const [m,v,r,ai] = await Promise.all([window.studio.materialsList(article.id),window.studio.articlesVersions(article.id),window.studio.reviewsList(article.id),window.studio.aiPending(article.id)]);
      setMaterials(m);setVersions(v);setReviews(r);setPendingAi(ai);setWordCount(countFromPlain(latest.contentPlain));
    } catch(e) { setError(String(e)); }
  }, [flushSave]);
  useEffect(()=>window.studio.onSyncChanged(()=>{void loadArticles();}),[loadArticles]);
  useEffect(()=>{
    let cancelled=false;
    if(!active){openEpoch.current++;void flushSave().then(ok=>{if(ok&&!cancelled)void window.studio.syncEditing(null);});}
    else if(session.current)void open(session.current.article);
    return ()=>{cancelled=true;};
  },[active,flushSave,open]);
  useEffect(() => {
    if (focusArticleId && articles.length) {
      const found = articles.find(a=>a.id===focusArticleId);
      if(found) { void open(found); onFocusHandled(); }
    }
  }, [focusArticleId,articles,open,onFocusHandled]);
  const edit = useCallback((patch: Parameters<DraftSession['edit']>[0]) => {
    const draft = session.current; if(!draft)return;
    draft.edit(patch);setCurrent({...draft.article});
    if(saveTimer.current)clearTimeout(saveTimer.current);
    saveTimer.current=setTimeout(()=>{void flushSave();},1000);
  }, [flushSave]);
  const onEditorChange = useCallback((json:string)=>edit({contentJson:json}),[edit]);
  useEffect(()=>window.studio.onFlush(flushSave),[flushSave]);
  useEffect(()=>()=>{if(saveTimer.current)clearTimeout(saveTimer.current);},[]);

  const setStatus = async (status: Article['status']) => {
    if (!current) return;
    try {
      if (status === 'ready') {
        const missing = REVIEW_CHECK_KEYS.filter(k => !reviews.some(r => r.checkKey === k && r.checked === 1));
        if (missing.length > 0) { setPanel('review'); setError(`还有 ${missing.length} 项审稿未确认，请在右侧完成。`); return; }
      }
      if (!(await flushSave())) return;
      const updated = await window.studio.articlesUpdate(current.id, {status});
      if(session.current)session.current.article=updated;setCurrent(updated);setReviews(await window.studio.reviewsList(updated.id));await loadArticles(); setError(''); if(status==='review')setPanel('review'); show('状态已更新：' + STATUS_LABELS[updated.status]);
    } catch (e) { setError(String(e)); }
  };

  const runAi = async (name: string, action: () => Promise<AiSuggestion>) => {
    const requestedId=current?.id;setAiBusy(name); setError('');
    try { if(!(await flushSave()))return null;setPanel('ai');const s = await action(); if(session.current?.article.id===requestedId)setPendingAi(await window.studio.aiPending(requestedId!)); show('AI 已产生建议，请审阅'); return s; }
    catch (e) { setError(String(e)); return null; } finally { setAiBusy(''); }
  };

  const applySuggestion = async (s: AiSuggestion) => {
    if (!current) return;
    try {
      if (!(await flushSave())) return;
      const result = await window.studio.aiAccept(s.id);
      session.current = new DraftSession(result.article,
        a => window.studio.articlesSaveContent(a.id,a.contentJson!,a.title,a.summary),
        (state,e)=>{setSaveState(state);if(e)setError(String(e));});
      setCurrent({...session.current.article});setReviews(await window.studio.reviewsList(result.article.id));setWordCount(result.wordCount);setSaveState('saved');
      setPendingAi(await window.studio.aiPending(current.id));
      const v = await window.studio.articlesVersions(current.id); setVersions(v);
      show('已采纳建议并创建可撤销快照');
    } catch (e) { setError('采纳失败：' + String(e)); }
  };
  const rejectSuggestion = async (s: AiSuggestion) => {
    try { await window.studio.aiDecide(s.id, 'rejected'); setPendingAi(await window.studio.aiPending(current!.id)); show('已拒绝，原文未改动'); }
    catch (e) { setError(String(e)); }
  };

  if (articles.length === 0 && !current) {
    return (
      <>
        <article className="empty-card"><div className="empty-symbol">✎</div><h2>工作室空着</h2><p>从选题中心转入文章，或在这里新建一篇。</p>
          <button className="primary" onClick={async () => {
            const article = await window.studio.articlesCreate({title: '未命名文章 ' + formatDate(new Date().toISOString(),timezone)});
            await loadArticles(); open(article);
          }}>新建文章</button>
        </article>
        {node}
      </>
    );
  }
  return (
    <div className={"studio-layout writing-layout"+(panel&&current?" with-panel":"")}>
      <div className="studio-topbar">
        <select aria-label="切换文章" value={current?.id ?? ''} onChange={e=>{const a=articles.find(a=>a.id===e.target.value);if(a)void open(a);}}>
          <option value="" disabled>选择文章</option>{articles.map(a=><option key={a.id} value={a.id}>{a.title} · {STATUS_LABELS[a.status]}</option>)}
        </select>
        <button className="ghost" onClick={async()=>{if(!(await flushSave()))return;const a=await window.studio.articlesCreate({title:'未命名文章 '+formatDate(new Date().toISOString(),timezone)});await loadArticles();void open(a);}}>+ 新建文章</button>
        <button className="ghost" onClick={async()=>{if(await flushSave()){await loadArticles();setShowManager(true);}}}>文章管理</button>
        <button className="primary" disabled={!current} title={current?'预览排版并推送公众号草稿':'请先选择文章'} onClick={async()=>{if(current&&await flushSave())setShowPublication(true);}}>推送到公众号</button>
        <span className="grow" />
        {current && <div className="studio-tools" aria-label="写作工具">{([['ai','AI 助手'],['layout','排版'],['materials','素材'],['review','审稿']] as const).map(([key,label])=><button key={key} className={'ghost'+(panel===key?' active':'')} aria-pressed={panel===key} onClick={()=>setPanel(panel===key?null:key)}>{label}{key==='ai'&&pendingAi.length>0?' · '+pendingAi.length:''}</button>)}</div>}
      </div>
      {current ? (
        <section className="writing-document">
          <div className="toolbar document-status">
            <span className={`save-state ${saveState}`}><span className="dot" />{
              saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已保存到本地数据库' : saveState === 'error' ? '保存失败' : '有未保存的更改'}</span>
            <span className="muted">{wordCount} 字</span>
            <div className="formatting-slot" ref={setToolbarTarget} />
            <span className="tag info">{STATUS_LABELS[current.status]}</span>
            <details className="document-more"><summary>更多操作</summary><div className="document-menu">            <button className="ghost" onClick={() => window.studio.articlesSnapshot(current.id, '手动版本').then(async v => { setVersions(await window.studio.articlesVersions(current.id)); show('已创建版本 ' + v.revisionNumber); })}>保存版本</button>
            <button className="ghost" onClick={() => setShowVersions(true)}>历史（{versions.length}）</button>
            <button className="ghost" onClick={async () => { if(!(await flushSave()))return; const r = await window.studio.exportArticle(current.id, 'markdown'); show('已导出 ' + r.fileName); }}>导出 MD</button>
            <button className="ghost" onClick={async () => { if(!(await flushSave()))return; const r = await window.studio.exportArticle(current.id, 'html'); show('已导出 ' + r.fileName); }}>导出 HTML</button></div></details>
          </div>
          <div className="document-scroll"><div className="toolbar document-workflow">
            {current.status === 'draft' && <button className="ghost" onClick={() => setStatus('writing')}>开始写作</button>}
            {current.status === 'writing' && <button className="ghost" onClick={() => setStatus('review')}>送审</button>}
            {current.status === 'review' && <button className="primary" onClick={() => setStatus('ready')}>完成审稿</button>}
            {current.status === 'ready' && <button className="primary" onClick={() => { setPublishAt(localInput(new Date(),timezone)); setShowPublish(true); }}>标记已发布</button>}
            {current.status !== 'published' && current.status !== 'archived' && <button className="ghost" onClick={() => setStatus('archived')}>归档</button>}
            {current.status === 'archived' && <button className="primary" onClick={() => setStatus('draft')}>取消归档</button>}
            {current.publishedAt && <span className="muted">发布于 {formatDateTime(current.publishedAt,timezone)}{current.publishedUrl ? ' · ' + current.publishedUrl : ''}</span>}
          </div>
          {error && <div className="error">{error}<button onClick={() => setError('')}>关闭</button></div>}
          <textarea aria-label="文章标题" rows={2} className="title-input" value={current.title} onChange={e => edit({title:e.target.value})} onBlur={() => flushSave()} />
          <details className="document-summary"><summary>摘要</summary>
            <textarea placeholder="摘要（一句话说明这篇文章给读者的价值）" value={current.summary ?? ''}
              onChange={e => edit({summary:e.target.value})}
              onBlur={() => {void flushSave();}} style={{minHeight: 54}} />
          </details>
          <ArticleEditor toolbarTarget={toolbarTarget} key={current.id} contentJson={current.contentJson} onChange={onEditorChange} onReady={editor => {editorRef.current=editor;}} />
          </div>
        </section>
      ) : <section className="card"><p className="muted">选择或新建一篇文章开始编辑。</p></section>}
      {current && (
        <aside className="ai-rail writing-panel" style={{display:panel?'block':'none'}} aria-label="辅助面板">
          <div className="panel-heading"><span>写作工具</span><button className="ghost" onClick={()=>setPanel(null)}>收起</button></div>
          <section className="card" hidden={panel!=='layout'}><h3>公众号排版</h3><button className="ghost" onClick={async()=>{if(await flushSave())setShowPublication(true);}}>预览与推送到公众号</button>          <div className="layout-toolbar"><label htmlFor="article-layout">排版模板</label><select id="article-layout" value={layout} disabled={layoutBusy} onChange={async e=>{const value=e.target.value as ArticleLayoutId;const targetId=current.id;setLayoutBusy(true);try{const selected=await window.studio.layoutSet(targetId,value);if(session.current?.article.id===targetId)setLayout(selected);}catch(e){setError(String(e));}finally{setLayoutBusy(false);}}}>{ARTICLE_LAYOUTS.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select><button className="ghost" disabled={layoutBusy} onClick={async()=>{if(!(await flushSave()))return;try{setLayoutHtml(await window.studio.layoutPreview(current.id));}catch(e){setError(String(e));}}}>排版预览</button><button className="ghost" disabled={layoutBusy} onClick={async()=>{if(!(await flushSave()))return;try{await window.studio.layoutCopy(current.id);show('已复制排版文字，可粘贴到公众号编辑器后检查');}catch(e){setError(String(e));}}}>复制排版内容</button><span className="hint">{ARTICLE_LAYOUTS.find(t=>t.id===layout)?.note}。仅改变预览和HTML导出，不改正文。</span></div>
</section>
          <section className="card" hidden={panel!=='materials'}>
            <h3>素材</h3>
            {materials.length === 0 && <p className="muted">还没有素材。</p>}
            {materials.map(m => (
              <div key={m.id} className="material-item">
                <span className="name" title={m.title ?? ''}>{m.type === 'image' ? '🖼 ' : m.type === 'link' ? '🔗 ' : '📄 '}{m.title}</span>
                <span>
                  <button onClick={() => window.studio.materialsOpen(m.id).catch(e => setError(String(e)))}>打开</button>
                  <button onClick={async () => { await window.studio.materialsDelete(m.id); setMaterials(await window.studio.materialsList(current.id)); }}>删除</button>
                </span>
              </div>
            ))}
            <div className="toolbar" style={{marginTop: 8}}>
              <button className="ghost" onClick={async () => { const m = await window.studio.materialsAddFile(current.id); if (m) { setMaterials(await window.studio.materialsList(current.id)); show('素材已加入'); } }}>上传文件</button>
            </div>
            <AddLinkForm onAdd={async (url, title) => { await window.studio.materialsAddLink(current.id, {url, title}); setMaterials(await window.studio.materialsList(current.id)); }} />
          </section>
          <section className="card" hidden={panel!=='ai'}>
            <h3>AI 助手</h3>
          <div className="writing-ai-actions"><button className="primary" disabled={!!aiBusy} onClick={()=>{setWriteBrief(defaultBrief);setWriteMode('draft');}}>AI起草全文</button><button className="ghost" disabled={!!aiBusy||!current.contentPlain?.trim()} onClick={()=>{setWriteBrief(defaultBrief);setWriteMode('rewrite');}}>全文优化</button><span className="hint">生成前确认写作要求，结果先预览，再决定采纳。</span></div>

            <div className="toolbar">
              <button className="ghost" disabled={!!aiBusy} onClick={() => runAi('outline', () => window.studio.aiSuggestOutline(current.id))}>{aiBusy === 'outline' ? '生成中…' : '提纲建议'}</button>
              <button className="ghost" disabled={!!aiBusy} onClick={() => {
                const editor=editorRef.current;
                const from=editor?.state.selection.from ?? 0, to=editor?.state.selection.to ?? 0;
                const selection=editor?.state.doc.textBetween(from,to,'\n') ?? '';
                if (!selection.trim()) { setError('请先在正文中选中要润色的文字'); return; }
                runAi('polish', () => window.studio.aiPolish(current.id, {from, to, text: selection}));
              }}>{aiBusy === 'polish' ? '生成中…' : '选区润色'}</button>
              <button className="ghost" disabled={!!aiBusy} onClick={() => runAi('fact', () => window.studio.aiFactChecks(current.id))}>{aiBusy === 'fact' ? '生成中…' : '事实核验'}</button>
            </div>
            {pendingAi.length === 0 && <p className="muted" style={{marginTop: 8}}>暂无待处理建议。AI 只给建议，不会自动改动正文。</p>}
            {pendingAi.map(s => (
              <div key={s.id} className="suggestion">
                <div className="head"><b>{labelFor(s.action)}</b><span className="muted">{formatDateTime(s.createdAt,timezone)}</span></div>
                {s.selectionAnchor?.startsWith('document:') ? <pre className="full-draft-preview">{s.suggestedText}</pre> : s.originalText && s.suggestedText ? (
                  <div className="diff"><div className="old">原文：{s.originalText}</div><div className="new">建议：{s.suggestedText}</div></div>
                ) : <pre>{s.suggestedText}</pre>}
                {s.reason && <p className="reason">{s.reason}</p>}
                <div className="toolbar">
                  {s.selectionAnchor && <button className="primary" onClick={() => {if(s.selectionAnchor?.startsWith('document:')&&!window.confirm('确认用此建议替换整篇正文？当前正文会先保存为历史版本，标题和摘要保留。'))return;void applySuggestion(s);}}>{s.selectionAnchor?.startsWith('document:')?'采纳全文':'采纳'}</button>}
                  <button className="ghost" onClick={() => rejectSuggestion(s)}>拒绝</button>
                  <button className="ghost" onClick={async () => {
                    const [from,to]=(s.selectionAnchor ?? '').split(':').map(Number);
                    if(s.selectionAnchor?.startsWith('document:')){setWriteBrief(defaultBrief);setWriteMode(s.action==='full-rewrite'?'rewrite':'draft');return;}
                    const next = s.action==='polish' ? await runAi('polish',()=>window.studio.aiPolish(current.id,{from,to,text:s.originalText ?? ''})) : s.action==='outline' ? await runAi('outline',()=>window.studio.aiSuggestOutline(current.id)) : await runAi('fact',()=>window.studio.aiFactChecks(current.id));
                    if(next) {await window.studio.aiDecide(s.id,'rejected');setPendingAi(await window.studio.aiPending(current.id));}
                  }}>重新生成</button>
                </div>
              </div>
            ))}
          </section>
          <section className="card" hidden={panel!=='review'}>
            <h3>审稿清单</h3>
            {REVIEW_CHECK_KEYS.map(key => {
              const row = reviews.find(r => r.checkKey === key);
              return (
                <label key={key} className="checkline">
                  <input type="checkbox" checked={row?.checked === 1} onChange={async e => {
                    setReviews(await window.studio.reviewsSet(current.id, key, e.target.checked));
                  }} />
                  {CHECK_LABELS[key]}
                </label>
              );
            })}
            <p className="hint">全部确认后，点击“完成审稿”进入待发布。</p>
          </section>
        </aside>
      )}
      {showPublication&&current&&<PublicationModal articleId={current.id} onClose={()=>{setShowPublication(false);void window.studio.layoutGet(current.id).then(setLayout);}}/>}
      {showManager && <ArticleManager articles={articles} onClose={()=>setShowManager(false)} onOpen={a=>{setShowManager(false);void open(a);}} onChanged={async(id,deleted)=>{
        if(current?.id===id){if(deleted){if(saveTimer.current)clearTimeout(saveTimer.current);session.current=null;setCurrent(null);setPanel(null);setError('');}else{const updated=await window.studio.articlesGet(id);if(session.current)session.current.article=updated;setCurrent(updated);setReviews(await window.studio.reviewsList(id));}}
        await loadArticles();
      }}/>}
      {layoutHtml && <Modal title="公众号排版预览" onClose={()=>setLayoutHtml(null)}><div className="layout-preview"><div className="toolbar"><button className="ghost" onClick={()=>setPreviewWidth(320)}>320px</button><button className="ghost" onClick={()=>setPreviewWidth(375)}>375px</button><button className="ghost" onClick={()=>setPreviewWidth(680)}>桌面宽度</button></div><iframe title="公众号排版预览" sandbox="" src={layoutHtml} style={{width:previewWidth,maxWidth:'100%',height:600,border:'1px solid #e8e5df',background:'white'}}/><p className="hint">这是按原模板风格改编的正文排版，不含示例品牌或海报占位。图片、横滑画册和品牌模块需补充实际素材；粘贴到公众号后台后仍需检查。</p><button className="ghost" onClick={()=>setLayoutHtml(null)}>关闭预览</button></div></Modal>}
      {writeMode && current && <Modal title={writeMode==='draft'?'AI起草全文 · 确认写作要求':'全文优化 · 确认写作要求'} onClose={()=>setWriteMode(null)}><p className="muted">标题：{current.title}。正文和摘要会作为上下文；这里补充你核验过的事实、素材或表达偏好，不会自动读取链接或附件。</p><label htmlFor="writing-brief">写作提示词</label><textarea id="writing-brief" value={writeBrief} onChange={e=>setWriteBrief(e.target.value)} style={{minHeight:220}}/><p className="hint">已在本地整理为结构、表达和事实约束，不为优化提示词额外请求API。生成全文可能比选区润色消耗更多输出token。</p><div className="actions"><button className="ghost" onClick={()=>setWriteBrief(defaultBrief)}>恢复推荐要求</button><button className="primary" disabled={!!aiBusy||!writeBrief.trim()} onClick={async()=>{const mode=writeMode;const result=await runAi('full-'+mode,()=>window.studio.aiWriteArticle(current.id,mode,writeBrief));if(result)setWriteMode(null);}}>{aiBusy?'生成中…':'确认并生成预览'}</button></div></Modal>}
      {showVersions && current && (
        <Modal title="历史版本" onClose={() => setShowVersions(false)}>
          <p className="hint">还原正文只修改标题和正文。归档文章请先点“取消归档”，即可重新显示在发布日历中。</p>
          <table className="list">
            <thead><tr><th>版本</th><th>原因</th><th>时间</th><th></th></tr></thead>
            <tbody>
              {versions.map(v => (
                <tr key={v.id}><td>#{v.revisionNumber}</td><td>{v.reason ?? '—'}</td><td>{formatDateTime(v.createdAt,timezone)}</td>
                  <td><button className="ghost" onClick={async () => {
                    if(!(await flushSave()))return;
                    const result = await window.studio.articlesRestoreVersion(current.id, v.id);
                    session.current = new DraftSession(result.article, a=>window.studio.articlesSaveContent(a.id,a.contentJson!,a.title,a.summary),(state,e)=>{setSaveState(state);if(e)setError(String(e));});
                    setCurrent(result.article);setReviews(await window.studio.reviewsList(result.article.id));setWordCount(result.wordCount); setSaveState('saved');
                    setVersions(await window.studio.articlesVersions(current.id)); setShowVersions(false); show('已恢复版本 #' + v.revisionNumber);
                  }}>还原此版本正文</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
      {showPublish && current && (
        <Modal title="标记已发布" onClose={() => setShowPublish(false)}>
          <p className="hint" style={{marginTop: 0}}>请在微信公众号后台实际发布后，再在这里登记。程序不会自动发布。</p>
          <label>实际发布时刻（{timezone}）</label>
          <input type="datetime-local" value={publishAt} onChange={e => setPublishAt(e.target.value)} />
          <label>文章链接（可选）</label>
          <input type="text" value={publishUrl} onChange={e => setPublishUrl(e.target.value)} placeholder="https://mp.weixin.qq.com/…" />
          <div className="actions">
            <button className="ghost" onClick={() => setShowPublish(false)}>取消</button>
            <button className="primary" onClick={async () => {
              try {
                if(!(await flushSave()))return;
                const updated = await window.studio.articlesPublish(current.id, localToUtc(publishAt,timezone), publishUrl || null);
                if(session.current)session.current.article=updated;setCurrent(updated);setReviews(await window.studio.reviewsList(updated.id));await loadArticles(); setShowPublish(false); show('已登记发布');
              } catch (e) { setError(String(e)); }
            }}>确认发布</button>
          </div>
        </Modal>
      )}
      {node}
    </div>
  );
}

const CHECK_LABELS: Record<string, string> = {
  'fact-check': '事实与数据已核验', 'title-review': '标题已斟酌', 'compliance': '合规检查（无违规表述）',
  'originality': '原创性与引用规范', 'final-read': '最终通读',
};
function labelFor(action: string): string {
  return action === 'full-draft' ? 'AI全文草稿' : action === 'full-rewrite' ? '全文优化预览' : action === 'outline' ? '提纲建议' : action === 'polish' ? '润色建议' : action === 'fact-check' ? '事实核验清单' : 'AI 建议';
}
function countFromPlain(plain: string | null): number {
  if (!plain) return 0;
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  return cjk + latin;
}
function AddLinkForm({onAdd}: {onAdd: (url: string, title: string) => Promise<void>}) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  return (
    <div className="toolbar" style={{marginTop: 8}}>
      <input type="text" placeholder="素材链接 https://…" value={url} onChange={e => setUrl(e.target.value)} style={{flex: 2}} />
      <input type="text" placeholder="标题（可选）" value={title} onChange={e => setTitle(e.target.value)} style={{flex: 1}} />
      <button className="ghost" onClick={async () => { if (url.trim()) { await onAdd(url.trim(), title.trim()); setUrl(''); setTitle(''); } }}>添加</button>
    </div>
  );
}
