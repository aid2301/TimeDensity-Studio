import {useTimezone} from '../timezone';
import React, {useEffect, useMemo, useState} from 'react';
import type {Article, MetricSnapshot} from '../../../../packages/contracts';
import {latestFollowers,growthFocus} from '../../../../packages/contracts/growth';
import {STATUS_LABELS, formatDateTime, useToast} from '../components/ui';

export function MetricsPage() {
  const timezone=useTimezone();
  const [articles, setArticles] = useState<Article[]>([]);
  const [snapshots, setSnapshots] = useState<MetricSnapshot[]>([]);
  const [error, setError] = useState('');
  const [scope, setScope] = useState<'article' | 'account'>('account');
  const [articleId, setArticleId] = useState('');
  const [reads, setReads] = useState('');
  const [shares, setShares] = useState('');
  const [favorites, setFavorites] = useState('');
  const [likes, setLikes] = useState('');
  const [followers, setFollowers] = useState('');
  const [followersTotal,setFollowersTotal] = useState('');
  const [saving,setSaving] = useState(false);
  const [notes, setNotes] = useState('');
  const {show, node} = useToast();
  const load = async () => {
    const [a, m] = await Promise.all([window.studio.articlesList(), window.studio.metricsList()]);
    setArticles(a.filter(x => x.status === 'published'));
    setSnapshots(m);
  };
  useEffect(()=>window.studio.onSyncChanged(()=>{void load();}),[load]);
  useEffect(() => { load().catch(e => setError(String(e))); }, []);
  const published = articles;
  const byArticle = useMemo(() => {
    const map = new Map<string, MetricSnapshot[]>();
    for (const s of snapshots) {
      if (!s.articleId) continue;
      map.set(s.articleId, [...(map.get(s.articleId) ?? []), s]);
    }
    return map;
  }, [snapshots]);
  const account = snapshots.filter(s => s.metricScope === 'account').sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : 1));
  const add = async () => {
    if(saving)return;
    setSaving(true);setError('');
    try {
      if (scope === 'article' && !articleId) { setError('请选择文章'); return; }
      await window.studio.metricsAdd({
        articleId: scope === 'article' ? articleId : null, metricScope: scope,
        reads: reads ? Number(reads) : null, shares: shares ? Number(shares) : null,
        favorites: favorites ? Number(favorites) : null, likes: likes ? Number(likes) : null,
        followersDelta: scope === 'account' && followers ? Number(followers) : null,
        followersTotal: scope === 'account' && followersTotal !== '' ? Number(followersTotal) : null,
        notes: notes || null,
      });
      setReads(''); setShares(''); setFavorites(''); setLikes(''); setFollowers(''); setFollowersTotal(''); setNotes('');
      await load(); show('已录入（数据来自你手动填写，非抓取）');
    } catch (e) { setError(String(e)); } finally {setSaving(false);}
  };
  const currentFollowers=latestFollowers(snapshots);
  const chartData = account.filter(s=>s.followersTotal !== null).slice(-8).map(s => ({label: new Date(s.recordedAt).toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric',timeZone:timezone}), value: s.followersTotal!}));
  const maxValue = Math.max(1, ...chartData.map(d => Math.abs(d.value)));
  return (
    <>
      <div className="toolbar">
        <span className="muted">数据全部来自你按后台实际数字手动录入；程序不抓取、不预估、不伪造归因。</span>
      </div>
      {error && <div className="error">{error}<button onClick={() => setError('')}>关闭</button></div>}
      <section className="card" style={{marginBottom:16}}><h3>{currentFollowers === null || currentFollowers<100 ? '首要目标：100粉丝' : '粉丝增长与留存'}</h3>
        <p><strong style={{fontSize:30}}>{currentFollowers ?? '未录入'}</strong> <span className="muted">当前粉丝总量</span></p>
        {currentFollowers !== null && <progress className="growth-progress" aria-label="100粉丝目标进度" max={100} value={Math.min(currentFollowers,100)} />}
        <p className="muted">{growthFocus(currentFollowers)}</p><p className="hint">按公众号后台的实际总量录入；净增关注另行记录，不用累计净增数推算粉丝总量。</p>
      </section>
      <div className="grid2">
        <section className="card">
          <h3>录入指标</h3>
          <div className="toolbar">
            <button className={`ghost ${scope === 'article' ? 'active' : ''}`} onClick={() => setScope('article')}>文章级</button>
            <button className={`ghost ${scope === 'account' ? 'active' : ''}`} onClick={() => setScope('account')}>账号级</button>
          </div>
          {scope === 'article' && (
            <><label>文章</label>
            <select className="field" value={articleId} onChange={e => setArticleId(e.target.value)}>
              <option value="">选择已发布文章</option>
              {published.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select></>
          )}
          {scope === 'account' && <div><label htmlFor="followers-total">粉丝总量</label><input id="followers-total" type="number" min={0} step={1} value={followersTotal} onChange={e=>setFollowersTotal(e.target.value)} placeholder="填写公众号后台当前粉丝总数（可为0）" /></div>}
          <div className="grid3">
            <div><label>阅读</label><input type="number" min={0} value={reads} onChange={e => setReads(e.target.value)} /></div>
            <div><label>分享</label><input type="number" min={0} value={shares} onChange={e => setShares(e.target.value)} /></div>
            <div><label>收藏</label><input type="number" min={0} value={favorites} onChange={e => setFavorites(e.target.value)} /></div>
            <div><label>点赞</label><input type="number" min={0} value={likes} onChange={e => setLikes(e.target.value)} /></div>
            {scope === 'account' && <div><label>净增关注</label><input type="number" value={followers} onChange={e => setFollowers(e.target.value)} /></div>}
          </div>
          <label>来源备注</label>
          <input type="text" value={notes} onChange={e => setNotes(e.target.value)} placeholder="例如：公众号后台 2026-11-03 数据" />
          <div className="actions" style={{justifyContent: 'flex-start', marginTop: 14}}>
            <button className="primary" onClick={add} disabled={saving}>{saving?'保存中…':'录入'}</button>
          </div>
          <p className="hint">文章级不默认填写涨粉归因；只有你有可靠的单篇来源时才在备注说明。</p>
        </section>
        <section className="card">
          <h3>粉丝总量趋势</h3>
          {chartData.length === 0 ? <p className="muted">尚未记录粉丝总量，历史净增关注仍保留在下表。</p> : (
            <div className="bar-chart">
              {chartData.map((d, i) => (
                <div key={i} className="bar" style={{height: `${Math.max(2, (Math.abs(d.value) / maxValue) * 100)}%`}} title={`${d.label}: ${d.value}`}>
                  <b style={{fontSize:12}}>{d.value}</b>
                  <span>{d.label}</span>
                </div>
              ))}
            </div>
          )}

        </section>
      </div>
      <section className="card" style={{marginTop:16}}><h3>运营记录</h3>
          <table className="list" style={{marginTop: 18}}>
            <thead><tr><th>时间</th><th>范围</th><th>粉丝总量</th><th>阅读</th><th>净增关注</th><th></th></tr></thead>
            <tbody>
              {snapshots.slice(0, 12).map(s => (
                <tr key={s.id}>
                  <td>{formatDateTime(s.recordedAt,timezone)}</td>
                  <td>{s.metricScope === 'account' ? '账号' : (articles.find(a => a.id === s.articleId)?.title ?? '文章')}</td>
                  <td>{s.followersTotal ?? '—'}</td>
                  <td>{s.reads ?? '—'}</td>
                  <td>{s.followersDelta ?? '—'}</td>
                  <td><button className="ghost" onClick={async () => { await window.studio.metricsDelete(s.id); await load(); }}>删除</button></td>
                </tr>
              ))}
            </tbody>
          </table>
      </section>
      <section className="card" style={{marginTop: 16}}>
        <h3>文章级汇总</h3>
        {published.length === 0 ? <p className="muted">还没有已发布文章。</p> : (
          <table className="list">
            <thead><tr><th>文章</th><th>状态</th><th>发布日</th><th>最新阅读</th><th>快照数</th></tr></thead>
            <tbody>
              {published.map(a => {
                const list = byArticle.get(a.id) ?? [];
                const latest = [...list].sort((x, y) => (x.recordedAt < y.recordedAt ? 1 : -1))[0];
                return (
                  <tr key={a.id}>
                    <td style={{maxWidth: 300}}>{a.title}</td>
                    <td><span className="tag ok">{STATUS_LABELS[a.status]}</span></td>
                    <td>{formatDateTime(a.publishedAt,timezone)}</td>
                    <td>{latest?.reads ?? '—'}</td>
                    <td>{list.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {node}
    </>
  );
}
