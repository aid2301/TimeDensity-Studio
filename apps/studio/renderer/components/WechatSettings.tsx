import React,{useEffect,useState} from 'react';
export function WechatSettings(){
 const [appId,setAppId]=useState(''),[author,setAuthor]=useState(''),[secret,setSecret]=useState(''),[hasSecret,setHasSecret]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const receive=(s:{appId:string;author:string;hasSecret:boolean})=>{setAppId(s.appId);setAuthor(s.author);setHasSecret(s.hasSecret);setSecret('');};
 useEffect(()=>{window.studio.wechatSettingsGet().then(receive).catch(e=>setMessage(String(e)));},[]);
 return <section className="wechat-settings">
  <fieldset className="settings-group" disabled={busy}>
   <legend>公众号草稿箱</legend>
   <div className="settings-form-row"><label htmlFor="wechat-appid">公众号 AppID</label><input id="wechat-appid" type="text" value={appId} onChange={e=>setAppId(e.target.value)}/></div>
   <div className="settings-form-row"><label htmlFor="wechat-author">作者</label><input id="wechat-author" type="text" maxLength={32} value={author} onChange={e=>setAuthor(e.target.value)}/></div>
   <div className="settings-form-row"><label htmlFor="wechat-secret">AppSecret</label><div><input id="wechat-secret" type="password" autoComplete="new-password" placeholder={hasSecret?'留空保持不变':'输入 AppSecret'} value={secret} onChange={e=>setSecret(e.target.value)}/><p className="settings-help">{hasSecret?'已加密保存，留空不修改。':'尚未设置。'}凭据仅在本机加密保存。</p></div></div>
  </fieldset>
  <div className="save-row"><button className="ghost" disabled={busy} onClick={async()=>{setBusy(true);try{const result=await window.studio.wechatImportCredentials();if(result){receive(result);setMessage('凭据已导入并加密保存');}}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>导入凭据文件</button><button className="primary" disabled={busy} onClick={async()=>{setBusy(true);try{receive(await window.studio.wechatSettingsSet({appId,author,secret:secret||undefined}));setMessage('公众号配置已保存');}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>{busy?'处理中…':'保存公众号配置'}</button></div>
  <p role="status" className="muted">{message}</p>
  <p className="hint">微信需开通草稿接口权限并设置 IP 白名单。保存配置后，可在文章工作室生成封面、预览并推送草稿；发表仍在公众号后台完成。</p>
 </section>;
}
