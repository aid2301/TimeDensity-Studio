#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Minimal Editorial v1 文章构建器。

输入一个 article.json，输出与当前确认版一致的公众号 HTML，并可选生成
900x384 封面。输出 HTML 只使用内联样式和 section/p/h2 等公众号友好标签。

用法：
  python build_article.py --input article.json --out article.html --cover-out cover.png
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_TEMPLATE = ROOT / "01-模板" / "minimal-editorial-v1" / "template.html"

TEXT_PRIMARY = "#1c1c1a"
TEXT_BODY = "#3f3f3b"
TEXT_MUTED = "#8a857c"
ACCENT = "#a4844f"
LINE = "#e8e5df"
LINE_STRONG = "#d8d3ca"
SURFACE_SOFT = "#f4f3f0"
SERIF = "'Noto Serif SC','Songti SC',SimSun,serif"
SANS = "'PingFang SC','Microsoft YaHei','Helvetica Neue',Arial,sans-serif"


class BuildError(ValueError):
    """输入数据不符合模板契约。"""


def inline(text: Any) -> str:
    from editorial_normalize import clean_text
    value = clean_text(text)
    pieces = re.split(r"(`[^`]+`)", value)
    out = []
    for part in pieces:
        if part.startswith('`') and part.endswith('`') and len(part) > 1:
            out.append('<span style="font-family:Consolas,Monaco,monospace;font-size:14px;background-color:#f4f3f0;padding:1px 5px;color:#1c1c1a;overflow-wrap:anywhere;">'+html.escape(part[1:-1], quote=False)+'</span>')
        else:
            escaped = html.escape(part, quote=False)
            escaped = re.sub(r"\*\*(.+?)\*\*", r'<strong style="color:#1c1c1a;">\1</strong>', escaped)
            escaped = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r'<em>\1</em>', escaped)
            out.append(escaped.replace('`','').replace('\n', '<br>'))
    return ''.join(out)


def attr(text: Any) -> str:
    return html.escape(str(text or ""), quote=True)


def require_text(data: dict[str, Any], key: str, context: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise BuildError(f"{context}.{key} 必须是非空字符串")
    return value.strip()


def render_header(data: dict[str, Any]) -> str:
    title = require_text(data, "title", "article")
    title_lines = data.get("title_lines")
    if title_lines is None:
        title_lines = [line.strip() for line in title.split("\n") if line.strip()]
    if not isinstance(title_lines, list) or not all(isinstance(x, str) and x.strip() for x in title_lines):
        raise BuildError("article.title_lines 必须是字符串数组")
    if not 1 <= len(title_lines) <= 3:
        raise BuildError("article.title_lines 最多 3 行")
    title_html = "<br>".join(inline(x.strip()) for x in title_lines)
    longest_line = max(len(x.strip()) for x in title_lines)
    title_size = 31
    kicker = str(data.get("kicker") or "").strip()
    deck = str(data.get("deck") or "").strip()

    parts = [
        '    <section style="padding:42px 26px 34px;background-color:#ffffff;">',
    ]
    if kicker:
        parts.append(
            f'      <section style="font-size:11px;letter-spacing:3px;color:{ACCENT};'
            f'margin-bottom:22px;font-weight:600;">{inline(kicker)}</section>'
        )
    parts.extend(
        [
            f'      <h1 style="font-family:{SERIF};font-size:26px;font-size:clamp(26px,4.6vw,{title_size}px);font-weight:600;margin:0 0 22px;'
            f'line-height:1.55;color:{TEXT_PRIMARY};letter-spacing:1px;">{title_html}</h1>',
            f'      <section style="width:38px;height:2px;background-color:{ACCENT};margin-bottom:22px;"></section>',
        ]
    )
    if deck:
        parts.append(
            f'      <p style="font-size:14px;margin:0;line-height:1.8;color:{TEXT_MUTED};'
            f'letter-spacing:1px;">{inline(deck)}</p>'
        )
    parts.append("    </section>")
    return "\n".join(parts)


def render_quote(text: Any, *, compact: bool = False) -> str:
    margin = "22px 0" if compact else "30px 0 32px"
    size = "17px" if compact else "17px"
    return (
        f'      <section style="padding:4px 0 4px 20px;border-left:2px solid {ACCENT};margin:{margin};">\n'
        f'        <p style="font-family:{SERIF};font-size:{size};line-height:2;margin:0;'
        f'color:#2c2c29;">{inline(text)}</p>\n'
        "      </section>"
    )


def render_callout(text: Any) -> str:
    return (
        f'      <section style="padding:24px 0;border-top:1px solid {LINE};'
        f'border-bottom:1px solid {LINE};margin:30px 0;text-align:center;">\n'
        f'        <p style="font-family:{SERIF};font-size:18px;line-height:1.9;margin:0;'
        f'color:{TEXT_PRIMARY};">{inline(text)}</p>\n'
        "      </section>"
    )


def render_paragraph(text: Any) -> str:
    return (
        f'      <p style="font-size:16px;line-height:2.05;margin:0 0 20px;'
        f'color:{TEXT_BODY};">{inline(text)}</p>'
    )


def render_subhead(block: dict[str, Any]) -> str:
    title = require_text(block, "title", "subhead")
    eyebrow = str(block.get("eyebrow") or "").strip()
    out = [
        f'      <section style="padding:2px 0 2px 18px;border-left:2px solid {ACCENT};'
        f'margin:28px 0 18px;">'
    ]
    if eyebrow:
        out.append(
            f'        <p style="font-size:11px;letter-spacing:2px;color:{ACCENT};'
            f'margin:0 0 6px;font-weight:600;">{inline(eyebrow)}</p>'
        )
    out.extend(
        [
            f'        <h3 style="font-family:{SERIF};font-size:19px;font-weight:600;'
            f'margin:0;color:{TEXT_PRIMARY};line-height:1.7;">{inline(title)}</h3>',
            "      </section>",
        ]
    )
    return "\n".join(out)


def render_facts(block: dict[str, Any]) -> str:
    items = block.get("items")
    if not isinstance(items, list) or not items:
        raise BuildError("facts.items 必须是非空数组")
    title = str(block.get("title") or "关键事实").strip()
    out = [
        f'      <section style="padding:22px 18px;background-color:{SURFACE_SOFT};margin:26px 0;">',
        f'        <p style="font-size:12px;letter-spacing:2px;color:{TEXT_MUTED};'
        f'margin:0 0 12px;">{inline(title)}</p>',
    ]
    for item in items:
        if isinstance(item, str):
            label, text = "", item
        elif isinstance(item, dict):
            label, text = str(item.get("label") or "").strip(), str(item.get("text") or "").strip()
        else:
            raise BuildError("facts.items 的每一项必须是字符串或 {label,text}")
        if not label and not text:
            continue
        content = f'<strong style="color:{TEXT_PRIMARY};">{inline(label)}</strong>　{inline(text)}' if label else inline(text)
        out.append(f'        <p style="font-size:14px;line-height:1.95;margin:0 0 8px;color:{TEXT_BODY};">{content}</p>')
    if out[-1].startswith("        <p") and "margin:0 0 8px" in out[-1]:
        out[-1] = out[-1].replace("margin:0 0 8px", "margin:0")
    out.append("      </section>")
    return "\n".join(out)


def render_numbered(block: dict[str, Any]) -> str:
    items = block.get("items")
    if not isinstance(items, list) or not items:
        raise BuildError("numbered.items 必须是非空数组")
    title = str(block.get("title") or "").strip()
    out = [
        f'      <section style="padding:22px 18px;background-color:{SURFACE_SOFT};margin:26px 0;">'
    ]
    if title:
        out.append(
            f'        <p style="font-size:12px;letter-spacing:2px;color:{TEXT_MUTED};'
            f'margin:0 0 12px;">{inline(title)}</p>'
        )
    for index, item in enumerate(items, 1):
        if isinstance(item, dict):
            label = str(item.get("label") or "").strip()
            text = str(item.get("text") or "").strip()
            content = f'<strong style="color:{TEXT_PRIMARY};">{inline(label)}</strong>　{inline(text)}' if label else inline(text)
        else:
            content = inline(item)
        out.append(
            f'        <p style="font-size:14px;line-height:1.9;margin:0 0 8px;color:{TEXT_BODY};">'
            f'<span style="color:{ACCENT};">{index:02d}</span>　{content}</p>'
        )
    if out[-1].startswith("        <p") and "margin:0 0 8px" in out[-1]:
        out[-1] = out[-1].replace("margin:0 0 8px", "margin:0")
    out.append("      </section>")
    return "\n".join(out)


def render_list(block: dict[str, Any]) -> str:
    items = block.get("items")
    if not isinstance(items, list) or not items:
        raise BuildError("list.items 必须是非空数组")
    out: list[str] = []
    title = str(block.get("title") or "").strip()
    if title:
        out.append(
            f'      <p style="font-size:14px;letter-spacing:1px;color:{TEXT_MUTED};'
            f'margin:0 0 10px;">{inline(title)}</p>'
        )
    for item in items:
        if isinstance(item, dict):
            label = str(item.get("label") or "").strip()
            text = str(item.get("text") or "").strip()
            content = f'<strong style="color:{TEXT_PRIMARY};">{inline(label)}</strong>　{inline(text)}' if label else inline(text)
        else:
            content = inline(item)
        out.append(
            f'      <p style="font-size:14px;line-height:1.9;margin:0 0 8px;'
            f'color:#6b675f;"><span style="color:{ACCENT};">—</span>　{content}</p>'
        )
    if out and out[-1].startswith('      <p') and 'margin:0 0 8px' in out[-1]:
        out[-1] = out[-1].replace("margin:0 0 8px", "margin:0")
    return "\n".join(out)


def render_checklist(block: dict[str, Any]) -> str:
    items = block.get("items")
    if not isinstance(items, list) or not items:
        raise BuildError("checklist.items 必须是非空数组")
    title = str(block.get("title") or "自检清单").strip()
    out = [
        f'      <section style="padding:22px 18px;background-color:{SURFACE_SOFT};margin:28px 0;">',
        f'        <p style="font-size:12px;letter-spacing:2px;color:{TEXT_MUTED};'
        f'margin:0 0 12px;">{inline(title)}</p>',
    ]
    for item in items:
        out.append(
            f'        <p style="font-size:14px;line-height:1.95;margin:0 0 7px;'
            f'color:{TEXT_BODY};">□　{inline(item)}</p>'
        )
    if out[-1].startswith("        <p") and "margin:0 0 7px" in out[-1]:
        out[-1] = out[-1].replace("margin:0 0 7px", "margin:0")
    out.append("      </section>")
    return "\n".join(out)


def render_stat(block: dict[str, Any]) -> str:
    label = str(block.get("label") or "").strip()
    value = require_text(block, "value", "stat")
    eyebrow = (
        f'        <p style="font-size:12px;letter-spacing:1px;color:{TEXT_MUTED};'
        f'margin:0 0 10px;">{inline(label)}</p>\n'
        if label
        else ""
    )
    return (
        f'      <section style="padding:28px 18px;background-color:{SURFACE_SOFT};'
        f'margin:30px 0;text-align:center;">\n'
        f"{eyebrow}"
        f'        <p style="font-family:Georgia,\'Times New Roman\',serif;font-size:36px;'
        f'line-height:1.25;color:{TEXT_PRIMARY};margin:0;">{inline(value)}</p>\n'
        "      </section>"
    )


def render_steps(block: dict[str, Any]) -> str:
    items = block.get("items")
    if not isinstance(items, list) or not items:
        raise BuildError("steps.items 必须是非空数组")
    out: list[str] = []
    for index, item in enumerate(items, 1):
        if not isinstance(item, dict):
            raise BuildError("steps.items 必须是对象数组")
        meta = str(item.get("meta") or f"STEP {index:02d}").strip()
        title = require_text(item, "title", f"steps.items[{index}]")
        text = str(item.get("text") or "").strip()
        border = f"border-top:1px solid {LINE};" if index > 1 else f"border-top:1px solid {LINE};"
        out.extend(
            [
                f'      <section style="padding:20px 0;{border}">',
                f'        <p style="font-size:12px;color:{ACCENT};margin:0 0 6px;'
                f'letter-spacing:1px;">{inline(meta)}</p>',
                f'        <h3 style="font-size:17px;font-weight:600;margin:0 0 10px;'
                f'color:{TEXT_PRIMARY};">{inline(title)}</h3>',
            ]
        )
        if text:
            out.append(
                f'        <p style="font-size:15px;line-height:1.95;margin:0;'
                f'color:{TEXT_BODY};">{inline(text)}</p>'
            )
        out.append("      </section>")
    if out:
        # 最后一个步骤补底边，保证组块完整
        for i in range(len(out) - 1, -1, -1):
            if out[i].startswith('      <section style="padding:20px 0;'):
                out[i] = out[i].replace('padding:20px 0;', f'padding:20px 0;border-bottom:1px solid {LINE};')
                break
    return "\n".join(out)


def render_image(block: dict[str, Any]) -> str:
    src = require_text(block, "src", "image")
    alt = str(block.get("alt") or "").strip()
    caption = str(block.get("caption") or "").strip()
    out = [
        f'      <section style="margin:28px 0;">',
        f'        <img src="{attr(src)}" alt="{attr(alt)}" style="width:100%;height:auto;display:block;" />',
    ]
    if caption:
        out.append(
            f'        <p style="font-size:12px;line-height:1.8;color:{TEXT_MUTED};'
            f'text-align:center;margin:8px 0 0;">{inline(caption)}</p>'
        )
    out.append("      </section>")
    return "\n".join(out)


def render_block(block: Any) -> str:
    if not isinstance(block, dict):
        raise BuildError("block 必须是对象")
    kind = str(block.get("type") or "").strip()
    if kind == "paragraph":
        return render_paragraph(require_text(block, "text", "paragraph"))
    if kind == "quote":
        return render_quote(require_text(block, "text", "quote"))
    if kind == "callout":
        return render_callout(require_text(block, "text", "callout"))
    if kind == "subhead":
        return render_subhead(block)
    if kind == "facts":
        return render_facts(block)
    if kind == "numbered":
        return render_numbered(block)
    if kind == "list":
        return render_list(block)
    if kind == "checklist":
        return render_checklist(block)
    if kind == "stat":
        return render_stat(block)
    if kind == "steps":
        return render_steps(block)
    if kind == "image":
        return render_image(block)
    raise BuildError(f"不支持的 block.type: {kind!r}")


def render_intro(data: dict[str, Any]) -> str:
    paragraphs = data.get("intro") or []
    if not isinstance(paragraphs, list):
        raise BuildError("article.intro 必须是字符串数组")
    lead_quote = data.get("intro_quote")
    if not paragraphs and not lead_quote and not data.get("lead"):
        return ""
    out = [
        f'    <section style="padding:32px 24px 36px;background-color:#ffffff;border-top:1px solid {LINE};">'
    ]
    if data.get("lead"):
        out.append(
            f'      <p style="font-family:{SERIF};font-size:17px;line-height:2;'
            f'margin:0 0 26px;color:#2c2c29;">{inline(require_text(data, "lead", "article"))}</p>'
        )
    for paragraph in paragraphs:
        out.append(render_paragraph(paragraph))
    if lead_quote:
        # 统一使用上下细线的居中引用，与已确认版本一致
        out.append(render_callout(lead_quote))
    # 去掉最后一段的尾部外边距，避免多余空白
    if out and out[-1].startswith('      <p') and 'margin:0 0 20px' in out[-1]:
        out[-1] = out[-1].replace("margin:0 0 20px", "margin:0")
    out.append("    </section>")
    return "\n".join(out)


def render_sections(data: dict[str, Any]) -> str:
    sections = data.get("sections") or []
    if not isinstance(sections, list):
        raise BuildError("article.sections 必须是数组")
    rendered: list[str] = []
    for index, section in enumerate(sections, 1):
        if not isinstance(section, dict):
            raise BuildError(f"sections[{index}] 必须是对象")
        title = require_text(section, "title", f"sections[{index}]")
        number = str(section.get("number") or f"{index:02d}").strip()
        eyebrow = str(section.get("eyebrow") or "").strip()
        label = f"{number} / {eyebrow}" if eyebrow else number
        title_html = "<br>".join(('<span style="white-space:nowrap;">'+inline(x.strip())+'</span>') if "_" in x else inline(x.strip()) for x in section.get("title_lines", title.split("\n")) if x.strip())
        out = [
            f'    <section style="padding:34px 24px 38px;background-color:#ffffff;'
            f'border-top:1px solid {LINE};">',
            f'      <section style="font-size:12px;letter-spacing:2px;color:{ACCENT};'
            f'margin-bottom:10px;font-weight:600;">{inline(label)}</section>',
            f'      <h2 style="font-family:{SERIF};font-size:23px;font-weight:600;'
            f'margin:0 0 28px;color:{TEXT_PRIMARY};line-height:1.65;">{title_html}</h2>',
        ]
        blocks = section.get("blocks") or []
        if not isinstance(blocks, list) or not blocks:
            raise BuildError(f"sections[{index}].blocks 必须是非空数组")
        for block in blocks:
            out.append(render_block(block))
        # 去掉正文最后一段多余的外边距
        for i in range(len(out) - 1, -1, -1):
            if out[i].startswith('      <p') and 'margin:0 0 20px' in out[i]:
                out[i] = out[i].replace("margin:0 0 20px", "margin:0")
                break
        out.append("    </section>")
        rendered.append("\n".join(out))
    return "\n\n".join(rendered)


def render_closing(data: dict[str, Any]) -> str:
    closing = data.get("closing")
    if closing is None:
        return ""
    if not isinstance(closing, dict):
        raise BuildError("article.closing 必须是对象")
    title = require_text(closing, "title", "closing")
    eyebrow = str(closing.get("eyebrow") or "写在最后 / EPILOGUE").strip()
    paragraphs = closing.get("paragraphs") or []
    if not isinstance(paragraphs, list):
        raise BuildError("closing.paragraphs 必须是字符串数组")
    quote_text = str(closing.get("quote") or "").strip()
    out = [
        f'    <section style="padding:34px 24px 38px;background-color:{SURFACE_SOFT};'
        f'border-top:1px solid {LINE};">',
        f'      <section style="font-size:11px;letter-spacing:3px;color:{ACCENT};'
        f'margin-bottom:12px;font-weight:600;">{inline(eyebrow)}</section>',
        f'      <h2 style="font-family:{SERIF};font-size:24px;font-weight:600;'
        f'margin:0 0 24px;line-height:1.6;color:{TEXT_PRIMARY};">{inline(title)}</h2>',
    ]
    for paragraph in paragraphs:
        out.append(
            f'      <p style="font-size:16px;line-height:2;margin:0 0 20px;'
            f'color:{TEXT_BODY};">{inline(paragraph)}</p>'
        )
    if paragraphs and out[-1].startswith('      <p'):
        out[-1] = out[-1].replace("margin:0 0 20px", "margin:0")
    if quote_text:
        quote_margin = "24px" if paragraphs else "10px"
        out.extend(
            [
                f'      <section style="padding:2px 0 2px 18px;border-left:2px solid {ACCENT};'
                f'margin-top:{quote_margin};">',
                f'        <p style="font-family:{SERIF};font-size:21px;line-height:1.85;'
                f'margin:0;color:{TEXT_PRIMARY};font-weight:600;">{inline(quote_text)}</p>',
                "      </section>",
            ]
        )
    out.append("    </section>")
    return "\n".join(out)


def build_html(data: dict[str, Any], template_path: Path) -> tuple[str, list[str]]:
    if not isinstance(data, dict):
        raise BuildError("article.json 顶层必须是对象")
    template = template_path.read_text(encoding="utf-8")
    for marker in ("{{HEADER}}", "{{INTRO}}", "{{SECTIONS}}", "{{CLOSING}}"):
        if marker not in template:
            raise BuildError(f"模板缺少占位符 {marker}")
    out = (
        template.replace("{{HEADER}}", render_header(data))
        .replace("{{INTRO}}", render_intro(data))
        .replace("{{SECTIONS}}", render_sections(data))
        .replace("{{CLOSING}}", render_closing(data))
    )
    warnings: list[str] = []
    if len(data.get("title", "")) > 30:
        warnings.append("标题超过 30 字，公众号标题允许 64 字，但推荐控制在 30 字以内")
    if len(str(data.get("digest") or "")) > 120:
        warnings.append("摘要超过 120 字，微信草稿接口会截断")
    if re.search(r'(?:src|href)=["\']https?://', out, re.I):
        warnings.append("模板中包含外部图片或链接，微信可能过滤；建议上传为本地图片或微信图床")
    if "<script" in out.lower():
        raise BuildError("输出中包含 script，公众号模板禁止脚本")
    return out, warnings


def font_path(bold: bool = False) -> str:
    candidates = [
        Path("C:/Windows/Fonts/NotoSerifSC-VF.ttf"),
        Path("C:/Windows/Fonts/simsun.ttc"),
        Path("/System/Library/Fonts/Supplemental/Songti.ttc"),
        Path("/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc"),
        Path("/usr/share/fonts/truetype/noto/NotoSerifCJK-Regular.ttc"),
    ]
    for path in candidates:
        if path.exists():
            return str(path)
    raise BuildError("找不到可用的中文衬线字体；可在 build_article.py 的 font_path 中增加字体路径")


def fit_font(draw: Any, text: str, font_path_str: str, max_width: int, start: int = 42, minimum: int = 28):
    from PIL import ImageFont

    for size in range(start, minimum - 1, -1):
        font = ImageFont.truetype(font_path_str, size)
        try:
            font.set_variation_by_name("SemiBold")
        except Exception:
            pass
        bbox = draw.textbbox((0, 0), text, font=font)
        if bbox[2] - bbox[0] <= max_width:
            return font, size
    raise BuildError("封面标题过长，无法在 900px 宽度内排版；请拆成不超过 3 行的短句")


def make_cover(data: dict[str, Any], output_path: Path) -> Path:
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError as exc:
        raise BuildError("生成封面需要 Pillow：pip install Pillow") from exc
    cover = data.get("cover") or {}
    if not isinstance(cover, dict):
        raise BuildError("article.cover 必须是对象")
    title_lines = cover.get("title_lines")
    if not title_lines:
        raw = require_text(data, "title", "article")
        title_lines = [part.strip() for part in re.split(r"[：:]", raw, maxsplit=1) if part.strip()]
        if len(title_lines) == 1:
            title_lines = [raw]
    if not isinstance(title_lines, list) or not 1 <= len(title_lines) <= 3:
        raise BuildError("cover.title_lines 必须是 1-3 行字符串数组")

    image = Image.new("RGB", (900, 384), "#F4F3F0")
    draw = ImageDraw.Draw(image)
    sans = "C:/Windows/Fonts/msyh.ttc"
    if not Path(sans).exists():
        sans = font_path()
    serif = font_path()
    label_font = ImageFont.truetype(sans, 15)
    meta_font = ImageFont.truetype(sans, 13)
    sub_font = ImageFont.truetype(sans, 19)
    kicker = str(cover.get("kicker") or data.get("kicker") or "WECHAT · LONGFORM").strip()
    date = str(cover.get("date") or datetime.now().strftime("%Y / %m")).strip()
    subtitle = str(cover.get("subtitle") or data.get("deck") or "").strip()
    footer = str(cover.get("footer") or "公众号长文").strip()

    draw.text((92, 64), kicker, font=label_font, fill=ACCENT)
    draw.text((808, 64), date, font=meta_font, fill=TEXT_MUTED, anchor="ra")
    draw.rectangle((64, 104, 66, 274), fill=ACCENT)
    y = 102
    for line in title_lines:
        font, size = fit_font(draw, line, serif, 720, start=42, minimum=28)
        draw.text((92, y), line, font=font, fill=TEXT_PRIMARY)
        y += max(52, size + 12)
    if subtitle:
        draw.text((92, 296), subtitle, font=sub_font, fill="#6B675F")
    draw.line((92, 338, 808, 338), fill=LINE_STRONG, width=1)
    draw.text((92, 350), footer, font=meta_font, fill=TEXT_MUTED)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(output_path, quality=95)
    return output_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Minimal Editorial v1 文章构建器")
    parser.add_argument("--input", required=True, help="article.json 路径")
    parser.add_argument("--out", help="输出 HTML 路径，默认与输入同目录的 article.html")
    parser.add_argument("--cover-out", help="封面输出路径，默认与输入同目录的 cover.png")
    parser.add_argument("--no-cover", action="store_true", help="不生成封面")
    parser.add_argument("--template", default=str(DEFAULT_TEMPLATE), help="模板 HTML 路径")
    args = parser.parse_args()

    input_path = Path(args.input).resolve()
    if not input_path.exists():
        print(json.dumps({"ok": False, "error": f"找不到输入文件：{input_path}"}, ensure_ascii=False), file=sys.stderr)
        return 2
    try:
        data = json.loads(input_path.read_text(encoding="utf-8"))
        html, warnings = build_html(data, Path(args.template))
        output_path = Path(args.out) if args.out else input_path.with_name("article.html")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(html, encoding="utf-8")

        cover_path = None
        if not args.no_cover:
            cover_path = Path(args.cover_out) if args.cover_out else input_path.with_name("cover.png")
            make_cover(data, cover_path)

        result = {
            "ok": True,
            "html": str(output_path),
            "cover": str(cover_path) if cover_path else None,
            "characters": len(html),
            "warnings": warnings,
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (BuildError, json.JSONDecodeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
