import {lookup} from 'node:dns/promises';
import {request as httpRequest, type IncomingMessage} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {createBrotliDecompress, createGunzip, createInflate} from 'node:zlib';
import {Readability} from '@mozilla/readability';
import {parseHTML} from 'linkedom';
import ipaddr from 'ipaddr.js';
import {REFERENCE_TEXT_LIMIT, type ReferenceArticle} from '../../../packages/contracts/reference';

const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export function referenceUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error('请输入有效的文章链接'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('请使用公开的 HTTP 或 HTTPS 文章链接');
  }
  url.hash = '';
  if (url.href.length > 2048) throw new Error('文章链接过长');
  return url;
}

export function isPublicAddress(address: string): boolean {
  const ip = ipaddr.process(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

async function requestPublicPage(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(host, {all: true});
  if (!addresses.length || addresses.some(({address}) => !isPublicAddress(address))) {
    throw new Error('无法读取本机或内网地址');
  }
  signal.throwIfAborted();
  const address = addresses.find(item => item.family === 4) ?? addresses[0];
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    // Connect to the address already checked above and keep the original Host and TLS hostname.
    const req = request(url, {
      agent: false,
      family: address.family,
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
      signal,
      headers: {'Accept': 'text/html, application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'},
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function readPage(response: IncomingMessage): Promise<string> {
  const contentType = response.headers['content-type'] ?? '';
  if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
    throw new Error('这个链接没有返回文章网页');
  }
  const encoding = response.headers['content-encoding']?.toLowerCase();
  const decoder = encoding === 'br' ? createBrotliDecompress() : encoding === 'gzip' ? createGunzip()
    : encoding === 'deflate' ? createInflate() : null;
  if (encoding && encoding !== 'identity' && !decoder) throw new Error('网页使用了不支持的压缩格式');
  if (decoder) response.on('error', error => decoder.destroy(error));
  const stream = decoder ? response.pipe(decoder) : response;
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > MAX_PAGE_BYTES) throw new Error('网页太大，请手动粘贴原文');
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta[^>]*\bcharset\s*=\s*["']?([\w-]+)/i.exec(buffer.subarray(0, 2048).toString('latin1'))?.[1];
  return new TextDecoder(charset).decode(buffer);
}

export function extractReference(html: string, url: URL): ReferenceArticle {
  const {document} = parseHTML(html);
  const wechat = url.hostname === 'mp.weixin.qq.com';
  const body = wechat ? document.querySelector<HTMLElement>('#js_content') : null;
  const result = wechat ? null : new Readability(document, {maxElemsToParse: 50000}).parse();
  const container = body ?? document.createElement('div');
  if (result) container.innerHTML = result.content ?? '';
  container.querySelectorAll('script, style, noscript, iframe, svg').forEach(node => node.remove());
  container.querySelectorAll('p, div, section, h1, h2, h3, li, blockquote, br').forEach(node => node.after('\n'));
  const content = container.textContent?.split('\n').map(line => line.replace(/[\t\u00a0 ]+/g, ' ').trim()).filter(Boolean).join('\n\n') ?? '';
  if (content.length < 60) throw new Error('未识别到文章正文，网页可能要求登录或验证。可以手动粘贴原文');
  const title = (document.querySelector('#activity-name')?.textContent?.trim() || result?.title
    || document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '').trim();
  return {url: url.href, title: title.slice(0, 240), content: content.slice(0, REFERENCE_TEXT_LIMIT),
    truncated: content.length > REFERENCE_TEXT_LIMIT};
}

export async function fetchReference(value: string): Promise<ReferenceArticle> {
  let url = referenceUrl(value);
  const signal = AbortSignal.timeout(15000);
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      const response = await requestPublicPage(url, signal);
      try {
        if (REDIRECTS.has(response.statusCode ?? 0) && response.headers.location) {
          url = referenceUrl(new URL(response.headers.location, url).href);
          continue;
        }
        if (response.statusCode !== 200) throw new Error('来源网页返回 HTTP ' + response.statusCode + '，可以手动粘贴原文');
        return extractReference(await readPage(response), url);
      } finally { response.destroy(); }
    }
    throw new Error('来源网页跳转次数过多，可以手动粘贴原文');
  } catch (error) {
    if (signal.aborted) throw new Error('读取原文超时，可以手动粘贴原文');
    throw error;
  }
}
