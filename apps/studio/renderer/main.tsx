import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TIMEZONES,type StudioApiFull,type SystemInfo,type Timezone} from '../../../packages/contracts';
import './style.css';
import {TimezoneContext} from './timezone';
import {ThemeProvider} from './theme';
import {DashboardPage} from './pages/DashboardPage';
import {TopicsPage} from './pages/TopicsPage';
import {StudioPage} from './pages/StudioPage';
import {CalendarPage} from './pages/CalendarPage';
import {MetricsPage} from './pages/MetricsPage';
import {SettingsPage} from './pages/SettingsPage';
import appIcon from '../../../assets/app-icon.png';
declare global { interface Window {studio: StudioApiFull} }
const pages = [ ['首页','你的内容工作台','把想法，慢慢写成值得分享的内容。'], ['选题中心','从一个好问题开始','收集读者的问题，留下值得展开的角度。'], ['文章工作室','留出专注写作的空间','从提纲到定稿，每一次修改都由你决定。'], ['发布日历','让创作拥有自己的节奏','安排写作与发布，给每篇文章留出打磨的时间。'], ['运营数据','用真实反馈，理解内容','记录有来源的数据，观察长期的变化。'], ['系统设置','系统设置','管理界面、服务与本地数据。'] ];
function App() {
  const [page,setPage] = useState(0); const [info,setInfo] = useState<SystemInfo>();
  const [timezone,setTimezone] = useState<Timezone>('Asia/Shanghai'); const [status,setStatus] = useState('正在读取配置…'); const [error,setError] = useState('');
  const [focusArticle,setFocusArticle] = useState<string|null>(null);
  const load=()=>{setError('');setStatus('正在读取配置…');window.studio.info().then(v=>{setInfo(v);setTimezone(v.timezone);setStatus('配置已读取');}).catch(e=>{setError(String(e));setStatus('读取失败');});};
  useEffect(load,[]);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(()=>{if(contentRef.current)contentRef.current.scrollTop=0;},[page]);
  const openArticle = (id: string) => { setFocusArticle(id); setPage(2); };
  return <TimezoneContext.Provider value={timezone}>
    <div className="window-title" aria-hidden="true"><img src={appIcon} alt="" />时间密度 Studio</div>
    <div className="shell"><aside><img className="brand-mark" src={appIcon} alt="" /><div className="brand">时间密度<span>STUDIO / 内容工作台</span></div><nav aria-label="主导航">{pages.map((p,i)=><button key={p[0]} aria-current={page===i?'page':undefined} onClick={()=>setPage(i)}><span className="nav-index">0{i+1}</span>{p[0]}</button>)}</nav><div className="sidebar-note">本地优先 · 人工决定<br/><span>{info?.stage ?? 'P0'} / 本地工作台</span></div></aside><main><header><span>时间密度 / {pages[page][0]}</span><span className="badge">{info ? info.version + ' · ' + info.stage : '加载中'}</span></header><section className={"workspace"+(page===2?" writing-workspace":"")}>
    <p className="eyebrow">{page===0?'A SPACE FOR YOUR IDEAS':'TIMEDENSITY STUDIO'}</p><h1>{pages[page][1]}</h1><p className="intro">{pages[page][2]}</p>
    <div ref={contentRef} className={"page-content"+(page===2?" writing-content":page===5?" settings-content":"")}><div className="page-body">
    {page===0&&<DashboardPage onNavigate={setPage} />}
    {page===1&&<TopicsPage onOpenArticle={openArticle} />}
    <div hidden={page!==2}><StudioPage active={page===2} focusArticleId={focusArticle} onFocusHandled={()=>setFocusArticle(null)} /></div>
    {page===3&&<CalendarPage onOpenArticle={openArticle} />}
    {page===4&&<MetricsPage />}
    {page===5&&<SettingsPage onTimezoneSaved={setTimezone} />}
    </div></div>
  </section></main></div></TimezoneContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<ThemeProvider><App/></ThemeProvider>);
