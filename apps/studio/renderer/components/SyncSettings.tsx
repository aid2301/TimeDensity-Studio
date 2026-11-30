import React,{useCallback,useEffect,useRef,useState} from 'react';
import type {SyncConflict,SyncPayload,SyncStatus} from '../../../../packages/contracts/sync';

function syncErrorMessage(error: unknown) {
 const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
 const message = raw.replace(/^(?:Error: )?Error invoking remote method 'sync:[^']+': (?:\w*Error: )?/, '').trim();
 return message || '同步操作失败，请重试。';
}

function preview(payload:SyncPayload){if(!payload)return '此设备上已删除';const p=payload as any;let body='';if(p.contentJson){try{const walk=(node:any):string=>(node.text||'')+(node.content||[]).map(walk).join('\n');body=walk(JSON.parse(p.contentJson));}catch{body='正文暂不能预览';}}return [p.title||p.audience||'',p.summary||'',body].filter(Boolean).join('\n\n').slice(0,5000)||JSON.stringify(payload,null,2).slice(0,5000);}
export function SyncSettings({active}:{active:boolean}){
 const [status,setStatus]=useState<SyncStatus|null>(null),[conflicts,setConflicts]=useState<SyncConflict[]>([]);
 const [form,setForm]=useState({url:'',username:'',password:'',rememberAccount:true,allowHttpLan:false});
 const initialized=useRef(false);const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [error,setError]=useState('');
 const load=useCallback(async()=>{try{const [s,c]=await Promise.all([window.studio.syncStatus(),window.studio.syncConflicts()]);setStatus(s);setConflicts(c);if(!initialized.current){initialized.current=true;setForm(f=>({...f,url:s.config.url||f.url,username:s.config.username,rememberAccount:s.config.rememberAccount,allowHttpLan:s.config.allowHttpLan}));}}catch(e){setError(syncErrorMessage(e));}},[]);
 useEffect(()=>{void load();return window.studio.onSyncChanged(()=>{void load();});},[load]);
 useEffect(()=>{if(!active)return;const timer=setInterval(()=>{void load();},3000);return ()=>clearInterval(timer);},[active,load]);
 const action=async(job:()=>Promise<unknown>)=>{setBusy(true);setMessage('');setError('');try{await job();await load();}catch(e){setError(syncErrorMessage(e));}finally{setBusy(false);}};
 const loginDisabled = busy || !form.username.trim() || !form.password;
 const login = () => action(async () => {
  setStatus(await window.studio.syncLogin(form));
  setForm(previous => ({...previous, password: ''}));
  setMessage('登录成功，请选择是否开启同步');
 });
 if(!status)return error ? <p role="alert" className="error">{error}</p> : <p className="muted">正在读取同步配置…</p>;
 return <>
  {!status.config.loggedIn?<fieldset className="settings-group" disabled={busy}>
   <legend>登录同步账号</legend>
   <p className="settings-help">请使用在同步服务上创建的账号名和密码。</p>
   <div className="settings-form-row"><label htmlFor="sync-url">服务器地址</label><input id="sync-url" type="url" value={form.url} onChange={e=>setForm({...form,url:e.target.value})} placeholder="https://sync.example.com"/></div>
   <div className="settings-form-row"><label htmlFor="sync-username">账号名</label><input id="sync-username" type="text" autoComplete="username" value={form.username} onChange={e=>setForm({...form,username:e.target.value})}/></div>
   <div className="settings-form-row"><label htmlFor="sync-password">密码</label><input id="sync-password" type="password" autoComplete="current-password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!loginDisabled)void login();}}/></div>
   <label className="checkline sync-check"><input type="checkbox" checked={form.rememberAccount} onChange={e=>setForm({...form,rememberAccount:e.target.checked})}/>记住账号</label>
   <details className="settings-diagnostics"><summary>局域网连接选项</summary><label className="checkline"><input type="checkbox" checked={form.allowHttpLan} onChange={e=>setForm({...form,allowHttpLan:e.target.checked})}/>允许在可信局域网中使用 HTTP</label><p className="settings-help">公网访问请使用 HTTPS。</p></details>
   <div className="settings-actions"><button className="primary" disabled={loginDisabled} onClick={()=>void login()}>{busy?'登录中…':'登录同步账号'}</button></div>
   {error&&<p role="alert" className="error">{error}</p>}
   <p className="settings-help">勾选后会记住账号名。登录状态在本机加密保存，密码不会保存在本地。</p>
  </fieldset>:<>
   <fieldset className="settings-group"><legend>连接与同步</legend><dl className="settings-info"><dt>登录账号</dt><dd>{status.config.activeAccount}</dd><dt>同步服务</dt><dd>{status.config.url}</dd><dt>当前设备</dt><dd>{status.config.deviceName}</dd></dl>
    <label className="checkline"><input type="checkbox" checked={status.config.enabled} disabled={busy} onChange={e=>void action(async()=>{setStatus(await window.studio.syncEnable(e.target.checked));})}/>启用自动同步</label>
    <p className="settings-help">开启后，文章、选题、分类、排期、账号定位与素材会同步到你的服务器。断网时可继续编辑；AI 与公众号密钥保留在各设备。</p>
    <div className="settings-actions"><button className="primary" disabled={busy||status.busy||!status.config.enabled} onClick={()=>void action(async()=>{setStatus(await window.studio.syncNow());})}>{status.busy?'正在同步…':'立即同步'}</button><button className="ghost" disabled={busy||status.busy} onClick={()=>void action(async()=>{const result=await window.studio.syncTest();setMessage(result.message);})}>测试连接</button><button className="ghost" disabled={busy} onClick={()=>void action(async()=>{const s=await window.studio.syncLogout();setStatus(s);setForm(f=>({...f,username:s.config.username,password:''}));setMessage('已退出登录，本地内容继续保留');})}>退出登录</button></div>
   </fieldset>
   <fieldset className="settings-group"><legend>同步状态</legend>
    <p role="status" className={status.error?'error':'muted'}>{status.error|| (status.busy?'正在同步…':!status.config.enabled?'自动同步已暂停':status.conflicts?'有冲突待处理，其余内容继续同步':status.pendingDownloads?'有远端更新待应用，正在编辑的文章会在离开编辑后处理':status.pendingUploads?'有本地更改等待同步':status.lastSuccess?'同步已完成':'等待首次同步')}</p>
    <dl className="settings-info"><dt>上次成功连接</dt><dd>{status.lastSuccess?new Date(status.lastSuccess).toLocaleString('zh-CN'):'尚未同步'}</dd><dt>待上传</dt><dd>{status.pendingUploads} 项</dd><dt>待应用更新</dt><dd>{status.pendingDownloads} 项</dd><dt>冲突</dt><dd>{status.conflicts} 项</dd></dl>
   </fieldset>
  </>}
  {status.config.loggedIn&&error&&<p role="alert" className="error">{error}</p>}
  {message&&<p role="status" className="muted">{message}</p>}
  {conflicts.length>0&&<fieldset className="settings-group sync-conflicts"><legend>处理冲突</legend><p className="settings-help">选择以哪一端为主。文章的另一份内容会保存为草稿副本。</p>{conflicts.map(c=><details key={c.key}><summary>{String(c.local?.title||c.remote?.title||'账号定位')} · {new Date(c.createdAt).toLocaleString('zh-CN')}</summary><div className="sync-comparison"><div><h3>本机版本</h3><pre>{preview(c.local)}</pre></div><div><h3>服务器版本</h3><pre>{preview(c.remote)}</pre></div></div><div className="settings-actions"><button className="ghost" disabled={busy||status.busy} onClick={()=>void action(()=>window.studio.syncResolve(c.key,'local'))}>以本机为主</button><button className="ghost" disabled={busy||status.busy} onClick={()=>void action(()=>window.studio.syncResolve(c.key,'remote'))}>以服务器为主</button></div></details>)}</fieldset>}
 </>;
}
