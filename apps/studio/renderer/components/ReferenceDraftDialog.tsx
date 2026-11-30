import React, {useState} from 'react';
import type {Article} from '../../../../packages/contracts';
import {REFERENCE_DRAFT_LIMIT, REFERENCE_TEXT_LIMIT, type ReferenceDraft} from '../../../../packages/contracts/reference';
import {Modal} from './ui';

function referenceError(error: unknown) {
  return String(error).replace(/^(?:Error: )?Error invoking remote method 'reference:[^']+': (?:\w*Error: )?/, '');
}

export function ReferenceDraftDialog({audience, onClose, onSaved}: {
  audience: string;
  onClose: () => void;
  onSaved: (article: Article) => void;
}) {
  const [url, setUrl] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [angle, setAngle] = useState('');
  const [draft, setDraft] = useState<ReferenceDraft | null>(null);
  const [busy, setBusy] = useState<'fetch'|'angle'|'generate'|'save'|null>(null);
  const [error, setError] = useState('');

  const readReference = async () => {
    setBusy('fetch');
    setError('');
    try {
      const source = await window.studio.referenceFetch(url);
      setUrl(source.url);
      setSourceTitle(source.title);
      setSourceText(source.content);
      setTruncated(source.truncated);
    } catch (e) {
      setError(referenceError(e));
    } finally { setBusy(null); }
  };

  const suggestAngle = async () => {
    setBusy('angle');
    setError('');
    try {
      setAngle(await window.studio.referenceSuggestAngle(sourceTitle, sourceText));
    } catch (e) {
      setError(referenceError(e));
    } finally { setBusy(null); }
  };

  const generate = async () => {
    setBusy('generate');
    setError('');
    try {
      setDraft(await window.studio.referenceGenerate(url, sourceTitle, sourceText, angle));
    } catch (e) {
      setError(referenceError(e));
    } finally { setBusy(null); }
  };

  const save = async (candidate: ReferenceDraft) => {
    setBusy('save');
    setError('');
    try {
      const article = await window.studio.referenceCreate(url, sourceTitle, angle, candidate);
      onSaved(article);
    } catch (e) {
      setError(referenceError(e));
    } finally { setBusy(null); }
  };

  return <Modal title="参考仿写" onClose={()=>{if (!busy) onClose();}}>
    <form className="reference-flow" onSubmit={e=>{e.preventDefault(); if (!busy) void (draft ? save(draft) : generate());}}>
      {draft ? <>
        <p className="muted">预览并编辑新稿。确认后会创建选题和关联草稿，再打开文章工作室。</p>
        <label htmlFor="reference-draft-title">新稿标题</label>
        <input id="reference-draft-title" type="text" maxLength={240} required value={draft.title} disabled={!!busy}
          onChange={e=>setDraft({...draft, title:e.target.value})} />
        <label htmlFor="reference-draft-body">新稿正文</label>
        <textarea id="reference-draft-body" rows={14} maxLength={REFERENCE_DRAFT_LIMIT} required value={draft.body} disabled={!!busy}
          onChange={e=>setDraft({...draft, body:e.target.value})} />
      </> : <>
        <p className="muted">借鉴参考文章的切入点和写法，为「{audience}」写一篇自己的稿子。</p>
        <label htmlFor="reference-url">文章链接</label>
        <div className="reference-link">
          <input id="reference-url" type="url" maxLength={2048} required placeholder="https://…" value={url} disabled={!!busy}
            onChange={e=>{setUrl(e.target.value);setSourceTitle('');setSourceText('');setTruncated(false);setError('');}} />
          <button type="button" className="ghost" disabled={!!busy || !url.trim()} onClick={readReference}>
            {busy==='fetch'?'读取中…':'读取原文'}
          </button>
        </div>
        {sourceTitle && <p className="muted">参考标题 · {sourceTitle}</p>}
        <label htmlFor="reference-text">参考原文</label>
        <textarea id="reference-text" rows={5} maxLength={REFERENCE_TEXT_LIMIT} required value={sourceText} disabled={!!busy}
          placeholder="读取后可核对和调整。网页打不开时，可在这里粘贴原文。"
          onChange={e=>{setSourceText(e.target.value);setTruncated(false);}} />
        {truncated && <p className="hint">原文较长，目前只保留前 {REFERENCE_TEXT_LIMIT} 字，可手动替换成要参考的段落。</p>}
        <div className="reference-angle-heading">
          <label htmlFor="reference-angle">我的写作角度</label>
          <button type="button" className="ghost" disabled={!!busy || !sourceText.trim()} onClick={suggestAngle}>
            {busy==='angle'?'正在生成角度…':'AI 生成角度'}
          </button>
        </div>
        <textarea id="reference-angle" rows={3} maxLength={3000} required value={angle} disabled={!!busy}
          placeholder="可自己填写，也可让 AI 根据参考原文生成后再修改。"
          onChange={e=>setAngle(e.target.value)} />
        <p className="hint">生成角度或新稿时会把相关文字发送给当前配置的 AI 服务。</p>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="ghost" disabled={!!busy}
          onClick={()=>{if (draft) {setDraft(null);setError('');} else onClose();}}>{draft?'返回修改参考':'取消'}</button>
        <button type="submit" className="primary" disabled={!!busy || (draft ? !draft.title.trim() || !draft.body.trim() : !url.trim() || !sourceText.trim() || !angle.trim())}>
          {draft ? (busy==='save'?'保存中…':'建立选题并转入草稿') : (busy==='generate'?'生成中…':'生成新稿预览')}
        </button>
      </div>
    </form>
  </Modal>;
}
