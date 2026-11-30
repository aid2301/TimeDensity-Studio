import {useTimezone} from '../timezone';
import React, {useEffect, useState} from 'react';
import type {AiTopicSuggestion, Topic} from '../../../../packages/contracts';
import {latestFollowers,growthFocus} from '../../../../packages/contracts/growth';
import {Modal, TOPIC_STATUS_LABELS, useToast,formatDate} from '../components/ui';
import {AudienceField,DEFAULT_AUDIENCE,audienceBrief} from '../components/AudienceField';
import {ReferenceDraftDialog} from '../components/ReferenceDraftDialog';

import {ACCOUNT_THEME,DEFAULT_POSITIONING,positioningStage,type Positioning} from '../../../../packages/contracts/positioning';
const empty = {title: '', category: '', audience: DEFAULT_AUDIENCE as string, painPoint: '', angle: '', sourceType: 'manual', sourceNote: '', score: 70};

export function TopicsPage({onOpenArticle}: {onOpenArticle: (articleId: string) => void}) {
  const timezone=useTimezone();
  const [topics, setTopics] = useState<Topic[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Topic | 'new' | null>(null);
  const [form, setForm] = useState({...empty});
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'updated' | 'score'>('updated');
  const [positioning,setPositioning]=useState<Positioning|null>(null);
  const [positionOpen,setPositionOpen]=useState(false);const [draftPosition,setDraftPosition]=useState<Positioning>({...DEFAULT_POSITIONING});
  const [aiOpen, setAiOpen] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [aiTopic,setAiTopic] = useState<Topic|null>(null);
  const [followersTotal,setFollowersTotal] = useState<number|null>(null);
  const {show, node} = useToast();
  const load = () => window.studio.topicsList().then(setTopics).catch(e => setError(String(e)));
  useEffect(()=>window.studio.onSyncChanged(()=>{void load();window.studio.positioningGet().then(setPositioning).catch(e=>setError(String(e)));}),[load]);
  useEffect(() => { window.studio.positioningGet().then(setPositioning).catch(e=>setError(String(e)));load(); window.studio.metricsList().then(s=>setFollowersTotal(latestFollowers(s))).catch(e=>setError(String(e))); }, []);
  const save = async () => {
    try {
      if(!positioning)throw new Error('请先读取账号定位');
      const input = {title: form.title, category: form.category || null, audience: editing==='new'?positioning.audience:form.audience || null, painPoint: form.painPoint || null,
        angle: form.angle || null, sourceType: form.sourceType || null, sourceNote: form.sourceNote || null, score: form.score ? Number(form.score) : null};
      if (editing === 'new') await window.studio.topicsCreate(input);
      else if (editing) await window.studio.topicsUpdate((editing as Topic).id, input);
      setEditing(null); await load(); show('选题已保存');
    } catch (e) { setError(String(e)); }
  };
  const convert = async (topic: Topic) => {
    try {
      const article = await window.studio.articlesCreate({topicId: topic.id, title: topic.title, summary: topic.angle});
      await load(); show('已转为文章'); onOpenArticle(article.id);
    } catch (e) { setError(String(e)); }
  };
  const visible = topics
    .filter(t => !filter || (t.title + (t.category ?? '')).includes(filter))
    .filter(t => t.status !== 'archived' || filter)
    .sort((a, b) => sort === 'score' ? (b.score ?? 0) - (a.score ?? 0) : (a.updatedAt < b.updatedAt ? 1 : -1));
  return (
    <>
      <div className="toolbar">
        <button className="primary" onClick={() => { setForm({...empty}); setEditing('new'); }}>新建选题</button>
        <button className="ghost" disabled={!positioning} onClick={() => {setAiTopic(null);setAiOpen(true);}}>AI推荐选题</button>
        <button className="ghost" disabled={!positioning} onClick={()=>setReferenceOpen(true)}>参考仿写</button>
        <span className="grow" />
        <input type="text" placeholder="搜索标题/栏目" value={filter} onChange={e => setFilter(e.target.value)} style={{width: 200}} />
        <select className="field" style={{width: 130}} value={sort} onChange={e => setSort(e.target.value as 'updated' | 'score')}>
          <option value="updated">按更新</option><option value="score">按评分</option>
        </select>
      </div>
      {error && <div className="error">{error}<button onClick={() => setError('')}>关闭</button></div>}
      <section className="card" style={{marginBottom:16}}>
        <h3>账号定位</h3>
        <p>主主题：{ACCOUNT_THEME}</p>
        <p>目标读者：{positioning?.audience ?? '正在读取定位…'}</p>
        <p className="muted">{positioningStage(followersTotal)}</p>
        <p className="hint">{positioning?.relatedTrends ? '可试与读者相关的 AI 热点，事实仍需核验。' : '优先选择长期有参考价值的 AI 话题。'}</p>
        <button className="ghost" disabled={!positioning} onClick={()=>{setDraftPosition({...positioning!});setPositionOpen(true);}}>调整账号定位</button>
      </section>
      {positionOpen && <Modal title="调整账号定位" onClose={()=>setPositionOpen(false)}><p className="hint">先检查连续多篇的读者反馈，只有需求或自身优势持续变化时再调整；热点不等于换读者。</p><AudienceField id="account-audience" value={draftPosition.audience} onChange={v=>setDraftPosition(p=>({...p,audience:v}))}/><label><input type="checkbox" checked={draftPosition.relatedTrends} onChange={e=>setDraftPosition(p=>({...p,relatedTrends:e.target.checked}))}/>允许试验与目标读者相关的热点</label><p className="hint">不开启时优先有长期参考价值的 AI 内容；开启也不会自动联网追热点或编造实时信息。</p><div className="actions"><button onClick={()=>setPositionOpen(false)}>取消</button><button className="primary" onClick={async()=>{try{const saved=await window.studio.positioningSet(draftPosition);setPositioning(saved);setPositionOpen(false);show('账号定位已保存，历史选题未改动');}catch(e){setError(String(e));}}}>保存账号定位</button></div></Modal>}

      {visible.length === 0 ? (
        <article className="empty-card"><div className="empty-symbol">◇</div><h2>还没有选题</h2><p>从一个读者真正关心的问题开始。</p></article>
      ) : (
        <table className="list">
          <thead><tr><th>标题</th><th>栏目</th><th>来源</th><th>评分</th><th>状态</th><th>更新于</th><th></th></tr></thead>
          <tbody>
            {visible.map(t => (
              <tr key={t.id}>
                <td style={{maxWidth: 260}}>{t.title}</td>
                <td>{t.category ?? '—'}</td>
                <td>{t.sourceType ?? '—'}</td>
                <td>{t.score ?? '—'}</td>
                <td><span className={`tag ${t.status === 'converted' ? 'ok' : ''}`}>{TOPIC_STATUS_LABELS[t.status]}</span></td>
                <td>{formatDate(t.updatedAt,timezone)}</td>
                <td className="row-actions">
                  <button className="ghost" disabled={!positioning} onClick={()=>{setAiTopic(t);setAiOpen(true);}}>AI推荐</button>
                  <button className="ghost" onClick={() => { setForm({title: t.title, category: t.category ?? '', audience: t.audience ?? '', painPoint: t.painPoint ?? '', angle: t.angle ?? '', sourceType: t.sourceType ?? 'manual', sourceNote: t.sourceNote ?? '', score: t.score ?? 70}); setEditing(t); }}>编辑</button>
                  {t.status !== 'converted' && <button className="ghost" onClick={() => convert(t)}>转入文章</button>}
                  {t.status !== 'archived' && <button className="ghost" onClick={async () => { await window.studio.topicsArchive(t.id); await load(); }}>归档</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing !== null && (
        <Modal title={editing === 'new' ? '新建选题' : '编辑选题'} onClose={() => setEditing(null)}>
          <label htmlFor="tp-title">标题</label>
          <input id="tp-title" type="text" value={form.title} onChange={e => setForm({...form, title: e.target.value})} placeholder="读者会搜索的问题" />
          <div className="grid2">
            <div><label htmlFor="tp-category">栏目</label><input id="tp-category" type="text" value={form.category} onChange={e => setForm({...form, category: e.target.value})} /></div>
            <div><label>账号目标读者</label><p className="hint">{positioning?.audience}。在选题中心顶部统一调整。</p></div>
          </div>
          <label htmlFor="tp-pain">核心问题（痛点）</label>
          <textarea id="tp-pain" value={form.painPoint} onChange={e => setForm({...form, painPoint: e.target.value})} />
          <label htmlFor="tp-angle">内容角度</label>
          <textarea id="tp-angle" value={form.angle} onChange={e => setForm({...form, angle: e.target.value})} />
          <div className="grid2">
            <div><label htmlFor="tp-source">来源类型</label><input id="tp-source" type="text" value={form.sourceType} onChange={e => setForm({...form, sourceType: e.target.value})} /></div>
            <div><label>评分（0-100）</label><input type="number" min={0} max={100} value={form.score} onChange={e => setForm({...form, score: Number(e.target.value)})} /></div>
          </div>
          <label>来源与证据需求备注</label>
          <textarea value={form.sourceNote} onChange={e => setForm({...form, sourceNote: e.target.value})} placeholder="哪些资料需要核验、链接是否可信" />
          <div className="actions"><button className="ghost" onClick={() => setEditing(null)}>取消</button><button className="primary" onClick={save}>保存</button></div>
        </Modal>
      )}
      {aiOpen && positioning && <AiTopicDialog positioning={positioning} topic={aiTopic} followersTotal={followersTotal} onClose={() => setAiOpen(false)} onUse={async (s) => {
        const notes = [`AI推荐：${s.recommendationReason ?? ''}`];
        if (s.materialBasis) notes.push(`素材依据：${s.materialBasis}`);
        notes.push(`关注价值：${s.growthAction ?? ''}`, `需核验：${s.needsVerification}`);
        try { await window.studio.topicsCreate({title: s.title, category:aiTopic?.category ?? null, audience: s.audience, painPoint: s.painPoint, angle: s.angle, sourceType: 'ai-suggested', sourceNote: notes.join('\n'), score: null}); await load(); show('已加入选题库（资料仍需核验）'); }
        catch (e) { setError(String(e)); throw e; }
      }} />}
      {referenceOpen && positioning && <ReferenceDraftDialog audience={positioning.audience} onClose={()=>setReferenceOpen(false)} onSaved={article=>{
        setReferenceOpen(false);
        onOpenArticle(article.id);
      }} />}
      {node}
    </>
  );
}

function AiTopicDialog({onClose, onUse,topic,followersTotal,positioning}: {onClose: () => void; onUse: (s: AiTopicSuggestion) => Promise<void>;topic:Topic|null;followersTotal:number|null;positioning:Positioning}) {
  const audience=positioning.audience;
  const [question, setQuestion] = useState('');
  const [link, setLink] = useState('');
  const [items, setItems] = useState<AiTopicSuggestion[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding,setAdding] = useState(false);
  const [adopted,setAdopted] = useState<number[]>([]);
  const generate = async () => {
    setBusy(true); setError(''); setItems(null); setAdopted([]);
    try {
      const url = link.trim();
      const reference = url ? await window.studio.referenceFetch(url).catch(() => {
        throw new Error('无法读取参考链接的正文。请检查链接，或把相关段落粘贴到补充素材中并清空链接后重试。');
      }) : undefined;
      const topicContext = topic ? {
        title: topic.title,
        category: topic.category,
        painPoint: topic.painPoint,
        angle: topic.angle,
        sourceNote: topic.sourceNote,
      } : undefined;
      const results = await window.studio.aiSuggestTopics({
        audience,
        question,
        audienceBrief: audienceBrief(audience),
        topic: topicContext,
        reference,
      });
      setItems(results.map(s => ({...s, audience})));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={topic ? 'AI推荐 · '+topic.title : 'AI推荐选题'} onClose={onClose}>
      <p className="hint">{growthFocus(followersTotal)}</p>
      <p className="hint" style={{marginTop: 0}}>优先围绕你补充的问题和素材推荐选题，每条建议会说明用到了哪些素材、还需核验什么。</p>
      <p className="hint">账号主主题：{ACCOUNT_THEME}</p>
      <label>账号目标读者</label><p className="hint">{audience}（在选题中心顶部统一设置）</p>
      <label htmlFor="ai-topic-question">补充问题 / 素材（可选）</label>
      <textarea id="ai-topic-question" value={question} onChange={e => setQuestion(e.target.value)} disabled={busy} placeholder="例如：同一份长 PDF，直接上传和分段输入各会漏掉什么？我准备了原文和两组输出。" />
      <label htmlFor="ai-topic-link">参考链接（可选）</label>
      <input id="ai-topic-link" type="text" value={link} onChange={e => setLink(e.target.value)} disabled={busy} placeholder="公开文章链接，生成时会读取正文" />
      {error && <div className="error">{error}</div>}
      {items && (
        <div style={{marginTop: 14}}>
          {items.map((s, i) => (
            <div key={i} className="card" style={{marginBottom: 10}}>
              <h3>{s.title}</h3>
              <p className="muted">读者：{s.audience} · 痛点：{s.painPoint}</p>
              <p className="muted">角度：{s.angle}</p>
              {s.materialBasis && <p className="muted">素材依据：{s.materialBasis}</p>}
              <p className="muted">推荐理由：{s.recommendationReason}</p><p className="muted">关注价值：{s.growthAction}</p>
              <p className="hint">需核验：{s.needsVerification}</p>
              <button className="ghost" disabled={adding || adopted.includes(i)} onClick={async()=>{setAdding(true);try{await onUse(s);setAdopted(v=>[...v,i]);}catch(e){setError(String(e));}finally{setAdding(false);}}}>{adopted.includes(i)?'已加入选题库':'加入选题库'}</button>
            </div>
          ))}
        </div>
      )}
      <div className="actions">
        <button className="ghost" onClick={onClose}>关闭</button>
        <button className="primary" onClick={generate} disabled={busy || adding || !audience.trim()}>{busy ? '推荐中…' : '生成AI推荐'}</button>
      </div>
    </Modal>
  );
}
