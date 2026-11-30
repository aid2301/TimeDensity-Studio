import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {plainFromContentJson} from './repositories';

interface Inline {type: string; text?: string; marks?: {type: string}[]}
interface Block {type: string; content?: (Inline | Block)[]; attrs?: Record<string, unknown>}
interface Doc {type: 'doc'; content?: Block[]}

function inlineText(node: Inline): string {
  if (node.type !== 'text') return '';
  let text = node.text ?? '';
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') text = `**${text}**`;
    if (mark.type === 'italic') text = `*${text}*`;
    if (mark.type === 'code') text = `\`${text}\``;
    if (mark.type === 'strike') text = `~~${text}~~`;
  }
  return text;
}
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function blockToMarkdown(node: Block, depth = 0): string {
  const children = (node.content ?? []) as (Inline | Block)[];
  const text = () => children.map(c => c.type==='hardBreak'?'\n':('text' in (c as Inline) && (c as Inline).type === 'text') ? inlineText(c as Inline) : ('content' in (c as Block) ? blockToMarkdown(c as Block, depth + 1) : '')).join('');
  switch (node.type) {
    case 'heading': {
      const level = Number(node.attrs?.level ?? 1);
      return `${'#'.repeat(Math.min(Math.max(level, 1), 6))} ${text()}`;
    }
    case 'paragraph': return text();
    case 'blockquote': return children.map(c => '> ' + blockToMarkdown(c as Block, depth)).join('\n');
    case 'bulletList': return children.map(c => '- ' + blockToMarkdown(c as Block, depth + 1)).join('\n');
    case 'orderedList': return children.map((c, i) => `${i + 1}. ` + blockToMarkdown(c as Block, depth + 1)).join('\n');
    case 'listItem': return children.map(c => blockToMarkdown(c as Block, depth + 1)).join('\n');
    case 'codeBlock': return '```\n' + children.map(c => (c as Inline).text ?? '').join('') + '\n```';
    case 'horizontalRule': return '---';
    default: return text();
  }
}
function blockToHtml(node: Block): string {
  const children = (node.content ?? []) as (Inline | Block)[];
  const innerHtml = () => children.map(c => c.type === 'text' ? inlineHtml(c as Inline) : blockToHtml(c as Block)).join('');
  switch (node.type) {
    case 'hardBreak': return '<br/>';
    case 'heading': { const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6); return `<h${level}>${innerHtml()}</h${level}>`; }
    case 'paragraph': return `<p>${innerHtml()}</p>`;
    case 'blockquote': return `<blockquote>${children.map(c => blockToHtml(c as Block)).join('')}</blockquote>`;
    case 'bulletList': return `<ul>${children.map(c => `<li>${blockToHtml(c as Block)}</li>`).join('')}</ul>`;
    case 'orderedList': return `<ol>${children.map(c => `<li>${blockToHtml(c as Block)}</li>`).join('')}</ol>`;
    case 'listItem': return children.map(c => blockToHtml(c as Block)).join('');
    case 'codeBlock': return `<pre><code>${escapeHtml(children.map(c => (c as Inline).text ?? '').join(''))}</code></pre>`;
    case 'horizontalRule': return '<hr/>';
    default: return `<p>${innerHtml()}</p>`;
  }
}
function inlineHtml(node:Inline){let text=escapeHtml(node.text??'');for(const mark of node.marks??[]){const tag=({bold:'strong',italic:'em',code:'code',strike:'s'} as Record<string,string>)[mark.type];if(tag)text=`<${tag}>${text}</${tag}>`;}return text;}

export function toMarkdown(article: {title: string; summary: string | null; contentJson: string | null}): string {
  let body = '';
  if (article.contentJson) {
    try {
      const doc = JSON.parse(article.contentJson) as Doc;
      body = (doc.content ?? []).map(b => blockToMarkdown(b)).filter(s => s.trim().length > 0).join('\n\n');
    } catch { body = plainFromContentJson(article.contentJson ?? ''); }
  }
  const head = `# ${article.title}` + (article.summary ? `\n\n> ${article.summary}` : '');
  return `${head}\n\n${body}\n`;
}
export function toHtml(article: {title: string; summary: string | null; contentJson: string | null}): string {
  let body = '';
  if (article.contentJson) {
    try {
      const doc = JSON.parse(article.contentJson) as Doc;
      body = (doc.content ?? []).map(b => blockToHtml(b)).join('\n');
    } catch { body = `<p>${escapeHtml(plainFromContentJson(article.contentJson ?? ''))}</p>`; }
  }
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><title>${escapeHtml(article.title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;color:#242424;line-height:1.8}h1,h2,h3{line-height:1.4}blockquote{border-left:3px solid #B8794C;margin:0;padding:4px 16px;color:#555}pre{background:#f5f3ee;padding:12px;overflow:auto}img{max-width:100%}</style>
</head><body><h1>${escapeHtml(article.title)}</h1>${article.summary ? `<p><em>${escapeHtml(article.summary)}</em></p>` : ''}
${body}
</body></html>`;
}
export function writeExport(root: string, articleId: string, title: string, format: 'markdown' | 'html', content: string): string {
  const dir = path.join(root, 'data', 'exports');
  fs.mkdirSync(dir, {recursive: true});
  const safe = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || 'article';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `${safe}-${stamp}-${randomUUID().slice(0,8)}.${format === 'markdown' ? 'md' : 'html'}`);
  fs.writeFileSync(file, content, {encoding:'utf8',flag:'wx'});
  return file;
}
