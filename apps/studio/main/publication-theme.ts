import {parseHTML} from 'linkedom';
import {type PublicationTheme} from '../../../packages/contracts/publication';
import themes from './gzh-design/themes.json';

type DesignTheme = Exclude<PublicationTheme, 'minimal-editorial-v1'>;

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');
}

// The existing builder validates and escapes the article. Apply the upstream
// components to its HTML so imported blocks and uploaded images are preserved.
export function applyPublicationTheme(html: string, id: DesignTheme): string {
  const theme = themes[id];
  const {document} = parseHTML(html);
  const article = document.body.firstElementChild;
  if (!article) throw new Error('发布稿缺少正文容器');

  for (const element of article.querySelectorAll('[style]')) {
    const style = element.getAttribute('style')!;
    element.setAttribute('style', style
      .replace(/#(?:a4844f|8d7452|9b805b|9c805b|a88b65|a98d68|aa8c65|b59a73)\b/gi, theme.accent)
      .replace(/#(?:e9ddcc|efe4d4)\b/gi, theme.highlight));
  }

  for (const node of Array.from(article.querySelectorAll('p, h1, h2, h3, span, section, li, strong, code'))) {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType !== 3 || !child.textContent?.trim() || node.closest('[leaf]')) continue;
      const leaf = document.createElement('span');
      leaf.setAttribute('leaf', '');
      leaf.textContent = child.textContent;
      node.replaceChild(leaf, child);
    }
  }

  const sections = Array.from(article.children);
  let chapterNumber = 0;
  for (const section of sections.slice(1)) {
    const heading = Array.from(section.children).find(child => child.tagName === 'H2');
    if (heading) {
      chapterNumber++;
      const label = section.firstElementChild;
      const headingLabel = label?.textContent?.trim() ?? '';
      const labelParts = headingLabel.match(/^(\d+)\s*(?:\/\s*(.*))?$/);
      if (labelParts && !labelParts[2]) label?.remove();
      else if (label && labelParts?.[2]) {
        const leaf = document.createElement('span');
        leaf.setAttribute('leaf', '');
        leaf.textContent = labelParts[2];
        label.replaceChildren(leaf);
      }
      const title = Array.from(heading.childNodes).map(child =>
        child.nodeType === 1 && (child as Element).hasAttribute('leaf')
          ? (child as Element).innerHTML : child.toString()).join('');
      heading.insertAdjacentHTML('beforebegin', fill(theme.chapter, {
        number: labelParts?.[1] ?? String(chapterNumber).padStart(2, '0'),
        title,
      }));
      heading.remove();
    }
    for (const paragraph of Array.from(section.children).filter(child => child.tagName === 'P')) {
      paragraph.insertAdjacentHTML('beforebegin', fill(theme.paragraph, {text: paragraph.innerHTML}));
      paragraph.remove();
    }
    section.setAttribute('style', 'padding:0 12px 18px;overflow-wrap:anywhere;');
  }

  document.body.setAttribute('style', 'margin:0;padding:0;background:#fff;');
  document.body.innerHTML = fill(theme.container, {body: article.innerHTML});
  return document.toString();
}
