import {addDays,weekKeys,dayKey,localInput,localToUtc,nextPublication} from '../../../../packages/contracts/time';
import {useTimezone} from '../timezone';
import React, {useCallback, useEffect, useState} from 'react';
import type {Article, CalendarArticle} from '../../../../packages/contracts';
import {Modal, STATUS_LABELS, formatDate,formatDateTime, useToast} from '../components/ui';

export function CalendarPage({onOpenArticle}: {onOpenArticle: (id: string) => void}) {
  const timezone=useTimezone();
  const [articles, setArticles] = useState<CalendarArticle[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Article | null>(null);
  const [planValue, setPlanValue] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [viewDate, setViewDate] = useState(() => dayKey(new Date(),timezone));
  const [registerDay, setRegisterDay] = useState<string | null>(null);
  const [registerId, setRegisterId] = useState('');
  const [registerTime, setRegisterTime] = useState('20:30');
  const [registerMode, setRegisterMode] = useState<'plan'|'publish'>('plan');
  const [registerBusy, setRegisterBusy] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [aliasArticle, setAliasArticle] = useState<CalendarArticle | null>(null);
  const [aliasValue, setAliasValue] = useState('');
  const [aliasBusy, setAliasBusy] = useState(false);
  const [aliasError, setAliasError] = useState('');
  const {show, node} = useToast();
  const load = useCallback(() => window.studio.calendarArticles().then(setArticles).catch(e => setError(String(e))), []);
  useEffect(()=>window.studio.onSyncChanged(()=>{void load();}),[load]);
  useEffect(() => { void load(); }, [load]);
  const active = articles.filter(a => a.status !== 'archived');
  const days=weekKeys(new Date(localToUtc(viewDate+'T12:00',timezone)),timezone);
  const forDay=(key:string)=>active.filter(a=>{const date=a.status==='published'?a.publishedAt??a.plannedAt:a.plannedAt;return date&&dayKey(date,timezone)===key;});
  const overdue = active.filter(a => a.plannedAt && new Date(a.plannedAt) < new Date() && a.status !== 'published');
  return (
    <>
      <div className="toolbar">
        <span className="muted">默认节奏：周二、四、日 20:30（北京时间），可随文章修改。当前显示：{timezone}。</span>
      </div>
      <div className="toolbar calendar-controls">
        <button className="ghost" onClick={()=>setViewDate(addDays(viewDate,-7))}>上一周</button>
        <button className="ghost" onClick={()=>setViewDate(dayKey(new Date(),timezone))}>本周</button>
        <button className="ghost" onClick={()=>setViewDate(addDays(viewDate,7))}>下一周</button>
        <label>查看日期 <input aria-label="查看日期" type="date" min="2000-01-01" max="2099-12-31" value={viewDate} onChange={e=>{if(/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value))setViewDate(e.target.value);}} /></label>
        <span className="muted">{days[0]} 至 {days[6]}</span>
        <button className="primary calendar-register" onClick={()=>{
          setRegisterDay(viewDate);
          setRegisterId('');
          setRegisterTime('20:30');
          setRegisterMode('plan');
          setRegisterError('');
        }}>登记排期 / 发布</button>
      </div>
      {error && <div className="error">{error}<button onClick={() => setError('')}>关闭</button></div>}
      {overdue.length > 0 && (
        <div className="card" style={{marginBottom: 16, borderColor: 'var(--accent-border)', background: 'var(--accent-soft)'}}>
          <h3>已超过计划日期但未发布</h3>
          {overdue.map(a => <div key={a.id} className="kv"><span>{a.title}</span><span>{formatDate(a.plannedAt,timezone)} · {STATUS_LABELS[a.status]}</span></div>)}
        </div>
      )}
      <div className="cal-week">
        {days.map((d, i) => (
          <div key={i} data-date={d} className={`cal-day ${d===dayKey(new Date(),timezone) ? 'today' : ''}`}>
            <div className="d"><span>{['周一','周二','周三','周四','周五','周六','周日'][i]}</span><span>{d.slice(5)}</span></div>
            {forDay(d).map(a => (
              <button type="button" key={a.id} className={`cal-chip ${a.status === 'published' ? 'published' : ''}`} onClick={() => onOpenArticle(a.id)}
                aria-label={a.calendarAlias ? a.calendarAlias+' · '+a.title : a.title}
                title={a.title+' · '+formatDateTime(a.status==='published'?a.publishedAt??a.plannedAt:a.plannedAt,timezone)}>
                {a.calendarAlias || a.title}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="toolbar"><h2 style={{marginBottom: 12}}>{showArchived ? '已归档文章' : '全部未归档文章'}</h2><button className="ghost" onClick={() => setShowArchived(!showArchived)}>{showArchived ? '返回未归档文章' : `查看归档（${articles.length-active.length}）`}</button></div>
      <table className="list">
        <thead><tr><th>文章</th><th>状态</th><th>计划发布</th><th>实际发布</th><th></th></tr></thead>
        <tbody>
          {(showArchived ? articles.filter(a => a.status === 'archived') : active).length === 0 && <tr><td colSpan={5} className="muted">{showArchived ? '没有已归档文章。' : '还没有未归档文章，可查看归档并取消归档。'}</td></tr>}
          {(showArchived ? articles.filter(a => a.status === 'archived') : active).map(a => (
            <tr key={a.id}>
              <td className="calendar-article-title">
                {a.title}
                <div className="calendar-alias">
                  {a.calendarAlias && <span>别名：{a.calendarAlias}</span>}
                  <button type="button" onClick={()=>{
                    setAliasArticle(a);
                    setAliasValue(a.calendarAlias ?? '');
                    setAliasError('');
                  }}>{a.calendarAlias ? '编辑别名' : '设置别名'}</button>
                </div>
              </td>
              <td><span className={`tag ${a.status === 'published' ? 'ok' : a.status === 'ready' ? 'warn' : 'info'}`}>{STATUS_LABELS[a.status]}</span></td>
              <td>{formatDate(a.plannedAt,timezone)}</td>
              <td>{formatDate(a.publishedAt,timezone)}</td>
              <td className="row-actions">
                {a.status === 'archived' && <button className="primary" disabled={restoringId !== null} onClick={async () => {
                  setRestoringId(a.id);
                  try { await window.studio.articlesUpdate(a.id, {status: 'draft'}); await load(); setShowArchived(false); show('已取消归档，原计划日期已保留'); }
                  catch(e) { setError(String(e)); } finally { setRestoringId(null); }
                }}>{restoringId === a.id ? '处理中…' : '取消归档'}</button>}
                <button className="ghost" onClick={() => { setEditing(a); setPlanValue(a.plannedAt ? localInput(a.plannedAt,timezone) : localInput(nextPublication(new Date()),timezone)); }}>安排日期</button>
                {a.status === 'review' && <button className="ghost" onClick={() => onOpenArticle(a.id)}>去审稿</button>}
                {a.status === 'ready' && <button className="ghost" onClick={() => onOpenArticle(a.id)}>登记发布</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <div className="modal-mask" onClick={() => setEditing(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>安排发布计划</h3>
            <p className="muted">{editing.title}</p>
            <label>计划发布时间（{timezone}）</label>
            <input type="datetime-local" value={planValue} onChange={e => setPlanValue(e.target.value)} />
            <div className="actions">
              <button className="ghost" onClick={async () => { await window.studio.articlesUpdate(editing.id, {plannedAt: null}); setEditing(null); await load(); show('已清除计划日期'); }}>清除</button>
              <button className="ghost" onClick={() => setEditing(null)}>取消</button>
              <button className="primary" onClick={async () => {
                if (!planValue) { return; }
                try {await window.studio.articlesUpdate(editing.id, {plannedAt: localToUtc(planValue,timezone)});setEditing(null);await load();show('计划日期已更新');}catch(e){setError(String(e));}
              }}>保存</button>
            </div>
          </div>
        </div>
      )}
      {registerDay !== null && <Modal title="登记排期 / 发布" onClose={()=>{if(!registerBusy)setRegisterDay(null);}}>
        <form onSubmit={async e=>{
          e.preventDefault();
          if(registerBusy || !registerId || !registerDay || !registerTime) return;
          setRegisterBusy(true);
          setRegisterError('');
          try {
            const instant=localToUtc(registerDay+'T'+registerTime,timezone);
            if(registerMode==='publish') await window.studio.articlesPublish(registerId,instant);
            else await window.studio.articlesUpdate(registerId,{plannedAt:instant});
            await load();
            setViewDate(registerDay);
            setRegisterDay(null);
            show(registerMode==='publish'?'已登记实际发布':'已安排计划日期');
          } catch(e) { setRegisterError(String(e)); }
          finally { setRegisterBusy(false); }
        }}>
          <label>登记类型
            <select value={registerMode} onChange={e=>{setRegisterMode(e.target.value as 'plan'|'publish');setRegisterId('');}}>
              <option value="plan">安排计划日期</option>
              <option value="publish">补登记实际发布</option>
            </select>
          </label>
          <p className="hint">{registerMode==='publish'?'选择已完成审稿的待发布文章，按真实发布时间登记。':'支持为文章安排过去或未来的日期。'}</p>
          <label>文章
            <select aria-label="登记文章" value={registerId} onChange={e=>setRegisterId(e.target.value)}>
              <option value="">请选择文章</option>
              {active.filter(a=>registerMode==='plan'||a.status==='ready').map(a=><option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          </label>
          <label>登记日期 <input type="date" min="2000-01-01" max="2099-12-31" required value={registerDay} onChange={e=>setRegisterDay(e.target.value)} /></label>
          <label>时间（{timezone}）<input aria-label="登记时间" type="time" required value={registerTime} onChange={e=>setRegisterTime(e.target.value)} /></label>
          {registerError && <p className="error" role="alert">{registerError}</p>}
          <div className="actions">
            <button type="button" className="ghost" disabled={registerBusy} onClick={()=>setRegisterDay(null)}>取消</button>
            <button type="submit" className="primary" disabled={registerBusy||!registerId||!registerDay||!registerTime}>{registerBusy?'保存中…':'保存登记'}</button>
          </div>
        </form>
      </Modal>}
      {aliasArticle && <Modal title="日历别名" onClose={()=>{if(!aliasBusy)setAliasArticle(null);}}>
        <p className="muted">{aliasArticle.title}</p>
        <form onSubmit={async e=>{
          e.preventDefault();
          if(aliasBusy) return;
          setAliasBusy(true);
          setAliasError('');
          try {
            await window.studio.calendarSaveAlias(aliasArticle.id,aliasValue);
            await load();
            setAliasArticle(null);
            show(aliasValue.trim()?'已保存日历别名':'已清除日历别名');
          } catch(e) { setAliasError(String(e)); }
          finally { setAliasBusy(false); }
        }}>
          <label>日历别名<input type="text" value={aliasValue} maxLength={20} onChange={e=>setAliasValue(e.target.value)} autoFocus /></label>
          <p className="hint">建议用几个字概括。留空时，日历会显示原题的开头。</p>
          {aliasError && <p className="error" role="alert">{aliasError}</p>}
          <div className="actions">
            <button type="button" className="ghost" disabled={aliasBusy} onClick={()=>setAliasArticle(null)}>取消</button>
            <button type="submit" className="primary" disabled={aliasBusy}>{aliasBusy?'保存中…':'保存别名'}</button>
          </div>
        </form>
      </Modal>}
      {node}
    </>
  );
}
