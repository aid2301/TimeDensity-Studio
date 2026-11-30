"""Editorial v1.1: structural cleanup; preserve body wording and the source title."""
import copy
import re

PREFIX = r'^\s*(?:[一二三四五六七八九十百]+[、.．]|\d{1,2}[.．、)）])\s*'
LABELS = [('命名', 'NAMING'), ('归档', 'STRUCTURE'), ('结构', 'STRUCTURE'), ('维护', 'MAINTENANCE'), ('记录', 'CAPTURE'), ('步骤', 'ROUTINE'), ('复用', 'REUSE')]

def clean_text(value):
    text = str(value or '')
    text = re.sub(r'([“「『（])\s+', r'\1', text)
    text = re.sub(r'\s+([”」』）])', r'\1', text)
    text = re.sub(r'\[([^\]]+)\]\([^)]*\)', r'\1', text)
    return text.strip()

def title_lines(text, maximum=10):
    text = re.sub(PREFIX, '', clean_text(text))
    chunks = [s.strip() for s in re.split(r'[：:\n]|(?<=，)|(?<=、)|(?=别再|不要|让|最后|先从|把一周|用「)', text) if s.strip()]
    lines = []
    for chunk in chunks:
        if lines and len(lines[-1]) + len(chunk) <= maximum:
            lines[-1] += chunk
        else:
            lines.append(chunk)
    return lines

def normalize(data):
    data = copy.deepcopy(data)
    notes = []
    data['kicker'] = clean_text(data.get('kicker')) or 'WECHAT · LONGFORM'
    header = data.get('title_lines') or [data.get('title', '')]
    header = [clean_text(line) for line in header if clean_text(line)]
    joined = ''.join(header)
    if len(joined) > 30 and re.search('[：:]', joined):
        first = re.split('[：:]', joined, maxsplit=1)[0]
        if 6 <= len(first) <= 30:
            header = [first]
            notes.append('正文封面采用冒号前的主标题；完整草稿标题保持不变，请核对。')
    if len(header) == 1:
        text = header[0]
        if len(text) > 30 and re.search('[：:]', text):
            first = re.split('[：:]', text, maxsplit=1)[0]
            if 6 <= len(first) <= 30:
                text = first
                notes.append('正文封面采用冒号前的主标题；草稿完整标题保持不变，请核对。')
        header = title_lines(text)
    data['title_lines'] = header
    if len(header) > 3 or sum(map(len, header)) > 30:
        notes.append('正文封面标题建议缩短到30字内、最多三行；请在标题分行中调整，不以缩小字号硬塞。')
    if any(len(line) > 13 for line in header):
        notes.append('正文封面有较长标题行，请在语义停顿处分行，并检查375px预览。')
    deck = clean_text(data.get('deck'))
    if len(deck) > 28:
        if not data.get('lead'):
            data['lead'] = deck
        short = re.split('[，。；;！!?？（(]', deck, maxsplit=1)[0]
        data['deck'] = short if len(short) <= 28 else ''
        notes.append('长副标题已移到导语；首屏仅保留短句，请核对副标题。')
    else:
        data['deck'] = deck
    context = str(data.get('title', '')) + ' ' + str(data.get('lead', '')) + ' ' + deck
    if (not data.get('deck') or len(deck) > 28) and '命名' in context and ('归档' in context or '文件夹' in context):
        timed = '每周' in context and re.search(r'(?:10|十)\s*分钟', context)
        data['deck'] = '先定规则，再搭结构，每周10分钟维护。' if timed else '先定规则，再搭结构，最后做定期维护。'
        notes.append('副标题已按命名、归档与维护主题整理为短句，请核对。')
    cover = data.get('cover') or {}
    existing_cover = cover.get('title_lines') or []
    if not existing_cover or ''.join(existing_cover) == str(data.get('title', '')):
        cover['title_lines'] = header
    cover['subtitle'] = cover.get('subtitle') or data.get('deck', '')
    data['cover'] = cover
    if not data.get('deck'):
        notes.append('请补充一句28字以内的副标题，不要把摘要直接放在首屏。')
    for section in data.get('sections', []):
        section['title'] = re.sub(PREFIX, '', clean_text(section.get('title')))
        lines = section.get('title_lines') or title_lines(section['title'], 16)
        section['title_lines'] = [re.sub(PREFIX, '', clean_text(line)) for line in lines]
        if len(lines) > 3:
            notes.append('章节标题超过三行，请在章节内容中精简或手动分行。')
        section['eyebrow'] = clean_text(section.get('eyebrow')) or next((label for word, label in LABELS if word in section['title']), 'SECTION')
        blocks = []
        for block in section.get('blocks', []):
            block = copy.deepcopy(block)
            if block.get('type') == 'paragraph':
                text = clean_text(block.get('text'))
                small = re.fullmatch(r'(?:\*\*)?(\d{1,2}[.．、]\s*[^\n]{1,24}?)(?:\*\*)?', text)
                if small:
                    block = {'type': 'subhead', 'title': re.sub(PREFIX, '', small.group(1))}
                else:
                    block['text'] = text
            if block.get('type') == 'subhead':
                block['title'] = re.sub(PREFIX, '', clean_text(block.get('title')))
            blocks.append(block)
        if not any(b.get('type') in ['facts','numbered','list','checklist','stat','steps','quote','callout','subhead'] for b in blocks):
            run = 0
            for block in blocks:
                run = run + 1 if block.get('type') == 'paragraph' else 0
                if run == 3 and len(block.get('text', '')) <= 90:
                    block['type'] = 'callout'
                    break
        section['blocks'] = blocks
        emphasis = set(b.get('type') for b in blocks if b.get('type') in ['facts','numbered','checklist','stat','steps','quote','callout'])
        if len(emphasis) > 2:
            notes.append('章节“'+section['title'].replace('\n','')+'”强调组件超过两类，建议统一主要组件。')
        run = 0
        for block in blocks:
            run = run + 1 if block.get('type') == 'paragraph' else 0
            if run >= 4:
                notes.append('章节“'+section['title'].replace('\n','')+'”连续段落较密，建议补充小标题或清单。')
                break
    closing = data.get('closing')
    if closing and len(closing.get('paragraphs', [])) > 3:
        extra = closing['paragraphs'][:-3]
        if data.get('sections'):
            data['sections'][-1]['blocks'].extend({'type':'paragraph','text':text} for text in extra)
            closing['paragraphs'] = closing['paragraphs'][-3:]
            notes.append('结尾保留最后三段，前面的结尾段落移回末章，文字未删除。')
    if closing and sum(len(str(p)) for p in closing.get('paragraphs', [])) + len(closing.get('quote', '')) > 160:
        notes.append('结尾偏长，请精简至半屏左右。')
    return data, notes
