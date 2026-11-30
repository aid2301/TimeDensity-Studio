"""Local template renderer. No credentials and no network APIs."""
import base64
import io
import json
import sys
import tempfile
from pathlib import Path
from editorial_normalize import normalize
from build_article import build_html, make_cover, BuildError

ASSETS = Path(getattr(sys, '_MEIPASS', Path(__file__).resolve().parents[2])) / 'assets' / 'publish-suite'

def run(request):
    data = request.get('data')
    if request.get('sample'):
        data = json.loads((ASSETS / 'article.sample.json').read_text(encoding='utf-8'))
        return {'html': (ASSETS / 'article.html').read_text(encoding='utf-8'), 'cover': base64.b64encode((ASSETS / 'cover.png').read_bytes()).decode('ascii'), 'warnings': [], 'data': data}
    if not isinstance(data, dict):
        raise BuildError('发布稿必须是对象')
    if len(json.dumps(data)) > 2000000:
        raise BuildError('发布稿内容过长')
    for section in data.get('sections', []):
        for block in section.get('blocks', []):
            if block.get('type') == 'image':
                src = str(block.get('src', ''))
                if not src.startswith(('data:image/png;base64,', 'data:image/jpeg;base64,', 'data:image/gif;base64,', 'https://mmbiz.qpic.cn/', 'https://mmbiz.qlogo.cn/')):
                    raise BuildError('正文图片请通过软件选择附件图片，或使用微信图床链接')
    notes = []
    if not request.get('sample'):
        data, notes = normalize(data)
    rendered, warnings = build_html(data, ASSETS / 'template.html')
    warnings = notes + warnings
    with tempfile.TemporaryDirectory(prefix='timedensity-cover-') as directory:
        cover = make_cover(data, Path(directory) / 'cover.png').read_bytes()
    return {'html': rendered, 'cover': base64.b64encode(cover).decode('ascii'), 'warnings': warnings, 'data': data}

if __name__ == '__main__':
    try:
        request = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        result = run(request)
        sys.stdout.buffer.write(json.dumps({'ok': True, **result}, ensure_ascii=False).encode('utf-8'))
    except Exception as error:
        # Renderer errors cannot contain tokens: this process never receives any.
        message = str(error) if isinstance(error, (BuildError, ValueError, TypeError, KeyError)) else '本地模板生成失败'
        sys.stdout.buffer.write(json.dumps({'ok': False, 'error': message}, ensure_ascii=False).encode('utf-8'))
        sys.exit(1)
