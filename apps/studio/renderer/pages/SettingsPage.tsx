import {SyncSettings} from '../components/SyncSettings';
import {WechatSettings} from '../components/WechatSettings';
import React, {useEffect, useRef, useState} from 'react';
import type {AiSettings, SystemInfo, Timezone} from '../../../../packages/contracts';
import {useToast} from '../components/ui';
import {THEMES, useTheme} from '../theme';

const categories = [
  {id: 'general', label: '常规与外观', description: '调整界面配色与日期时间的显示方式。'},
  {id: 'ai', label: 'AI 服务', description: '配置写作助手使用的服务与模型。'},
  {id: 'wechat', label: '公众号', description: '管理公众号连接与草稿箱配置。'},
  {id: 'sync', label: '多端同步', description: '连接你的同步服务，在多台电脑间继续创作。'},
  {id: 'about', label: '关于与数据', description: '查看程序版本与本地数据位置。'},
] as const;
type Category = typeof categories[number]['id'];

export function SettingsPage({onTimezoneSaved}: {onTimezoneSaved:(zone: Timezone)=>void}) {
  const [category, setCategory] = useState<Category>('general');
  const panelBody = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [timezone, setTimezone] = useState<Timezone>('Asia/Shanghai');
  const [status, setStatus] = useState('正在读取配置…');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [aiForm, setAiForm] = useState({baseUrl: '', model: '', timeoutMs: 60000, temperature: 0.7, apiKey: ''});
  const [aiStatus, setAiStatus] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [usage,setUsage]=useState<Awaited<ReturnType<Window['studio']['aiUsage']>>|null>(null);
  const [testResult, setTestResult] = useState('');
  const {show, node} = useToast();
  const {theme, changeTheme, error: themeError} = useTheme();
  const currentTheme = THEMES.find(item => item.id === theme)!;
  const active = categories.find(item => item.id === category)!;
  const load = () => {
    setError(''); setStatus('正在读取配置…');
    window.studio.info().then(v => { setInfo(v); setTimezone(v.timezone); setStatus('配置已读取'); }).catch(e => { setError(String(e)); setStatus('读取失败'); });
    window.studio.aiSettingsGet().then(s => { setAi(s); setAiForm({baseUrl: s.baseUrl, model: s.model, timeoutMs: s.timeoutMs, temperature: s.temperature, apiKey: ''}); }).catch(e => setAiStatus('读取失败：' + String(e)));
  };
  useEffect(load, []);
  useEffect(()=>{window.studio.aiUsage().then(setUsage).catch(()=>{});},[]);
  useEffect(()=>{panelBody.current?.closest('.page-content')?.scrollTo({top:0});},[category]);
  const saveTimezone = async () => {
    setSaving(true); setError(''); setStatus('保存中…');
    try { const v = await window.studio.saveTimezone(timezone); setInfo(v); onTimezoneSaved(v.timezone);setStatus('已保存到本地数据库'); }
    catch (e) { setError(String(e)); setStatus('保存失败，请重试'); } finally { setSaving(false); }
  };
  const saveAi = async () => {
    setAiBusy(true); setAiStatus('保存中…');
    try {
      const s = await window.studio.aiSettingsSet({...aiForm, apiKey: aiForm.apiKey.trim() === '' ? null : aiForm.apiKey.trim()});
      setAi(s); setAiForm(f => ({...f, apiKey: ''})); setAiStatus('AI 设置已保存'); setTestResult(''); show('AI 设置已保存');
    } catch (e) { setAiStatus('保存失败：' + String(e)); } finally {setAiBusy(false);}
  };
  const testAi = async () => {
    setTesting(true); setTestResult('测试中…');
    try { const r = await window.studio.aiTestConnection(); setTestResult((r.ok ? '✓ ' : '✗ ') + r.message); }
    catch (e) { setTestResult('测试失败：' + String(e)); } finally {setTesting(false);}
  };
  return (
    <div className="settings-page">
        <div className="settings-categories" role="tablist" aria-label="设置分类" aria-orientation="horizontal" onKeyDown={e => {
          const index = categories.findIndex(item => item.id === category);
          const next = e.key === 'ArrowRight' ? (index + 1) % categories.length : e.key === 'ArrowLeft' ? (index + categories.length - 1) % categories.length : e.key === 'Home' ? 0 : e.key === 'End' ? categories.length - 1 : -1;
          if (next < 0) return;
          e.preventDefault(); setCategory(categories[next].id);
          document.getElementById('settings-tab-' + categories[next].id)?.focus();
        }}>
          {categories.map(item => <button key={item.id} type="button" role="tab" id={'settings-tab-' + item.id} aria-selected={category === item.id} aria-controls={'settings-panel-' + item.id} tabIndex={category === item.id ? 0 : -1} onClick={()=>setCategory(item.id)}>
            {item.label}
          </button>)}
        </div>
        <div className="settings-panel-body" ref={panelBody}>
          <p className="settings-description">{active.description}</p>
          <div role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general" hidden={category !== 'general'}>
            <fieldset className="settings-group">
              <legend>界面配色</legend>
              <p className="settings-help">以白为底，用细微的灰度与冷暖变化区分。选择后立即生效，自动保存。</p>
              <div className="theme-options" role="radiogroup" aria-label="界面配色">
                {THEMES.map(item => <label className="theme-option" key={item.id}>
                  <input type="radio" name="interface-theme" value={item.id} checked={theme === item.id} onChange={()=>changeTheme(item.id)}/>
                  <span className="theme-swatch" data-theme={item.id} aria-hidden="true"><i/><i/><i/></span>
                  <span>{item.name}</span>
                </label>)}
              </div>
              <p className="settings-theme-description">{currentTheme.name} · {currentTheme.description}</p>
              {themeError && <p role="alert" className="error">{themeError}</p>}
            </fieldset>
            <fieldset className="settings-group">
              <legend>日期与时间</legend>
              <div className="settings-form-row"><label htmlFor="timezone">显示时区</label><div><select id="timezone" value={timezone} disabled={!info || saving} onChange={e => { setTimezone(e.target.value as Timezone); setStatus('有未保存的更改'); }}><option value="Asia/Shanghai">北京时间（UTC+8）</option><option value="UTC">协调世界时（UTC）</option></select><p className="settings-help">用于日历、排期与时间记录的显示。</p></div></div>
              {error && <div role="alert" className="error">{error}<button onClick={load}>重新读取</button></div>}
            </fieldset>
            <div className="settings-actions"><button className="primary" disabled={!info || saving} onClick={saveTimezone}>{saving ? '保存中…' : '保存配置'}</button><span role="status">{status}</span></div>
          </div>
          <div role="tabpanel" id="settings-panel-ai" aria-labelledby="settings-tab-ai" hidden={category !== 'ai'}>
            <fieldset className="settings-group" disabled={aiBusy || testing}>
              <legend>连接配置</legend>
              <div className="settings-form-row"><label htmlFor="ai-base-url">服务地址</label><div><input id="ai-base-url" type="url" value={aiForm.baseUrl} onChange={e => setAiForm({...aiForm, baseUrl: e.target.value})} placeholder="https://api.deepseek.com"/><p className="settings-help">支持 OpenAI 兼容接口。</p></div></div>
              <div className="settings-form-row"><label htmlFor="ai-model">模型名称</label><input id="ai-model" type="text" value={aiForm.model} onChange={e => setAiForm({...aiForm, model: e.target.value})}/></div>
              <div className="settings-form-row"><label htmlFor="ai-api-key">API Key</label><div><input id="ai-api-key" type="password" value={aiForm.apiKey} onChange={e => setAiForm({...aiForm, apiKey: e.target.value})} placeholder={ai?.hasApiKey ? '留空保持不变' : '输入 API Key'} autoComplete="new-password"/><p className="settings-help">{ai?.hasApiKey ? '已保存：' + ai.apiKeyHint + '。留空不修改。' : '尚未设置。'}密钥仅在本机加密保存。</p></div></div>
            </fieldset>
            <fieldset className="settings-group" disabled={aiBusy || testing}>
              <legend>请求参数</legend>
              <div className="settings-form-row"><label htmlFor="ai-timeout">超时时间</label><div className="settings-input-unit"><input id="ai-timeout" type="number" min={1000} max={600000} step={1000} value={aiForm.timeoutMs} onChange={e => setAiForm({...aiForm, timeoutMs: Number(e.target.value)})}/><span>毫秒</span></div></div>
              <div className="settings-form-row"><label htmlFor="ai-temperature">生成温度</label><div><input id="ai-temperature" className="settings-short-input" type="number" min={0} max={2} step={0.1} value={aiForm.temperature} onChange={e => setAiForm({...aiForm, temperature: Number(e.target.value)})}/><p className="settings-help">范围 0–2，数值越低，输出越稳定。</p></div></div>
              {testResult && <p role="status" className="settings-connection-result">{testResult}</p>}
            </fieldset>
            <details className="settings-diagnostics"><summary>用量与服务信息</summary><p className="settings-help">{usage ? 'API 已报告用量的请求 ' + usage.reported + ' 次；输入 ' + usage.input + ' tokens，输出 ' + usage.output + '，缓存命中 ' + usage.cached + '，已报告请求命中率 ' + (usage.cacheRate === null ? '未报告' : (usage.cacheRate * 100).toFixed(1) + '%') : '读取用量中…'}。未返回缓存字段时不估算命中率。</p><p className="settings-help">提示词模板版本：{ai?.promptVersion ?? '—'}。网络不可用时，本地编辑仍可使用。</p></details>
            <div className="settings-actions"><button className="primary" onClick={saveAi} disabled={!ai || aiBusy || testing}>{aiBusy ? '保存中…' : '保存 AI 设置'}</button><button className="ghost" onClick={testAi} disabled={testing || aiBusy || !ai?.hasApiKey} title="测试已保存的服务配置">{testing ? '测试中…' : '测试连接'}</button><span role="status">{aiStatus}</span></div>
          </div>
          <div role="tabpanel" id="settings-panel-wechat" aria-labelledby="settings-tab-wechat" hidden={category !== 'wechat'}><WechatSettings/></div>
          <div role="tabpanel" id="settings-panel-sync" aria-labelledby="settings-tab-sync" hidden={category !== 'sync'}><SyncSettings active={category==='sync'}/></div>
          <div role="tabpanel" id="settings-panel-about" aria-labelledby="settings-tab-about" hidden={category !== 'about'}>
            <fieldset className="settings-group"><legend>时间密度 Studio</legend><p className="settings-about-description">本地优先的公众号内容工作台</p>{info ? <dl className="settings-info"><dt>应用版本</dt><dd>{info.version} / {info.stage}</dd><dt>数据库版本</dt><dd>{info.schema}</dd></dl> : <p className="settings-help">尚未取得系统信息。</p>}</fieldset>
            <fieldset className="settings-group"><legend>数据存储</legend>{info && <dl className="settings-info"><dt>程序目录</dt><dd>{info.root}</dd><dt>数据目录</dt><dd>{info.dataPath}</dd></dl>}<p className="settings-help">正文与素材保存在本地。推送草稿时，所选发布稿与配套图片会上传到公众号。</p><p className="settings-help">升级、回滚与备份，请使用程序目录中的「升级器」与「回滚器」。</p></fieldset>
          </div>
        </div>
      {node}
    </div>
  );
}
