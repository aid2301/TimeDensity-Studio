import {useTimezone} from '../timezone';
import React, {useEffect, useState} from 'react';
import type {DashboardInfo} from '../../../../packages/contracts';
import {growthFocus} from '../../../../packages/contracts/growth';
import {STATUS_LABELS, formatDate, formatDateTime} from '../components/ui';

export function DashboardPage({onNavigate}: {onNavigate: (page: number) => void}) {
  const timezone=useTimezone();
  const [info, setInfo] = useState<DashboardInfo | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { window.studio.dashboardInfo().then(setInfo).catch(e => setError(String(e))); }, []);
  useEffect(()=>window.studio.onSyncChanged(()=>{window.studio.dashboardInfo().then(setInfo).catch(e=>setError(String(e)));}),[]);
  if (error) return <div className="error">{error}<button onClick={() => location.reload()}>重试</button></div>;
  if (!info) return <p className="muted">正在读取真实数据…</p>;
  const total = Object.values(info.counts).reduce((a, b) => a + b, 0);
  return (
    <div className="dashboard">
      <section className="card dashboard-goal">
        <div className="dashboard-goal-summary">
          <h3>{info.followersTotal === null ? '先记录粉丝量' : info.followersTotal < 100 ? '当前优先：达到首个100粉丝' : '持续增长与读者留存'}</h3>
          {info.followersTotal !== null && <>
            <p className="dashboard-followers"><strong>{info.followersTotal}</strong><span>当前粉丝量</span></p>
            <progress className="growth-progress" aria-label="100粉丝目标进度" max={100} value={Math.min(info.followersTotal,100)} />
          </>}
          <p className="muted">{growthFocus(info.followersTotal)}</p>
        </div>
        <div className="toolbar">
          <button className="primary" onClick={()=>onNavigate(1)}>AI推荐选题</button>
          <button className="ghost" onClick={()=>onNavigate(4)}>录入粉丝量</button>
        </div>
      </section>
      <dl className="card dashboard-stats">
        <div><dt>本周已发布 / 本周计划</dt><dd>{info.weekPublished}/{info.weekPlanned}</dd></div>
        <div><dt>待审稿</dt><dd>{info.pendingReview}</dd></div>
        <div><dt>待发布</dt><dd>{info.readyCount}</dd></div>
        <div><dt>文章总数</dt><dd>{total}</dd></div>
      </dl>
      <div className="grid2 dashboard-details">
        <article className="card">
          <h3>下一篇计划</h3>
          {info.nextPlannedAt
            ? <p>{formatDateTime(info.nextPlannedAt,timezone)}</p>
            : <p className="muted">还没有计划日期。</p>}
          <h3 className="dashboard-upcoming">未来 7 天计划</h3>
          {info.upcoming.length === 0 ? <p className="muted">暂无安排。</p> : (
            <table className="list"><thead><tr><th>日期</th><th>文章</th><th>状态</th></tr></thead><tbody>
              {info.upcoming.map(a => <tr key={a.id}><td className="dashboard-date">{formatDate(a.plannedAt,timezone)}</td><td>{a.title}</td><td><span className="tag">{STATUS_LABELS[a.status]}</span></td></tr>)}
            </tbody></table>
          )}
        </article>
        <article className="card">
          <h3>最近内容</h3>
          {info.recentArticles.length === 0 ? <p className="muted">还没有文章。去「选题中心」创建第一个选题，或直接进入「文章工作室」。</p> : (
            <table className="list"><thead><tr><th>文章</th><th>状态</th><th>更新于</th></tr></thead><tbody>
              {info.recentArticles.map(a => <tr key={a.id}><td>{a.title}</td><td><span className="tag">{STATUS_LABELS[a.status]}</span></td><td><time dateTime={a.updatedAt}>{formatDateTime(a.updatedAt,timezone)}</time></td></tr>)}
            </tbody></table>
          )}
          <div className="toolbar">
            <button className="ghost" onClick={() => onNavigate(1)}>新建选题</button>
            <button className="ghost" onClick={() => onNavigate(2)}>继续编辑</button>
          </div>
        </article>
      </div>
    </div>
  );
}
