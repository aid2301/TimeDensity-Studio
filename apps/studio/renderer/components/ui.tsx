import {createPortal} from 'react-dom';
import React, {useCallback, useState} from 'react';
import {useEditor, EditorContent} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

export function ArticleEditor({contentJson, onChange, editable = true, onReady, toolbarTarget}: {toolbarTarget?: HTMLElement | null; onReady?: (editor: import('@tiptap/react').Editor) => void; contentJson: string | null; onChange: (json: string) => void; editable?: boolean}) {
  const editor = useEditor({
    extensions: [StarterKit],
    content: contentJson ? safeParse(contentJson) : '<p></p>',
    editable,
    onUpdate: ({editor}) => onChange(JSON.stringify(editor.getJSON())),
  });
  React.useEffect(()=>{if(editor)onReady?.(editor);},[editor,onReady]);
  // 切换文章时重载内容
  const [loaded, setLoaded] = React.useState(contentJson);
  React.useEffect(() => {
    if (editor && contentJson !== loaded) {
      setLoaded(contentJson);
      if (JSON.stringify(editor.getJSON()) !== contentJson) editor.commands.setContent(contentJson ? safeParse(contentJson) : '<p></p>', {emitUpdate: false});
    }
  }, [editor, contentJson, loaded]);
  const formatting = (
      <div className="toolbar editor-formatting" style={{margin: '6px 0 4px'}}>
        <button className="ghost" onClick={() => editor?.chain().focus().toggleBold().run()} disabled={!editable}>加粗</button>
        <button className="ghost" onClick={() => editor?.chain().focus().toggleItalic().run()} disabled={!editable}>斜体</button>
        <button className="ghost" onClick={() => editor?.chain().focus().toggleHeading({level: 2}).run()} disabled={!editable}>小标题</button>
        <button className="ghost" onClick={() => editor?.chain().focus().toggleBulletList().run()} disabled={!editable}>列表</button>
        <button className="ghost" onClick={() => editor?.chain().focus().toggleBlockquote().run()} disabled={!editable}>引用</button>
        <button className="ghost" onClick={() => editor?.chain().focus().undo().run()} disabled={!editable}>撤销</button>
      </div>
  );
  return (
    <div className="editor-shell">
      {toolbarTarget ? createPortal(formatting,toolbarTarget) : formatting}
      <EditorContent editor={editor} />
    </div>
  );
}
function safeParse(json: string): any {
  try { return JSON.parse(json); } catch { return '<p></p>'; }
}

export function Modal({title, children, onClose}: {title: string; children: React.ReactNode; onClose: () => void}) {
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function Toast({message}: {message: string}) {
  return <div className="toast">{message}</div>;
}

export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  const show = useCallback((text: string) => {
    setMessage(text);
    setTimeout(() => setMessage(null), 2600);
  }, []);
  const node = message ? <Toast message={message} /> : null;
  return {show, node};
}

export function formatDateTime(iso: string | null, timeZone: import('../../../../packages/contracts').Timezone): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {hour12: false,timeZone});
}
export function formatDate(iso: string | null, timeZone: import('../../../../packages/contracts').Timezone): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('zh-CN',{timeZone});
}
export const STATUS_LABELS: Record<string, string> = {
  draft: '草稿', outline: '提纲', writing: '写作中', review: '审稿中', ready: '待发布', published: '已发布', archived: '已归档',
};
export const TOPIC_STATUS_LABELS: Record<string, string> = {active: '活跃', converted: '已转文章', archived: '已归档'};
