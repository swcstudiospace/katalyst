#!/usr/bin/env python3
"""Derive the Katalyst production brand assets from the source artwork.

Source of truth: `katalyst-logo-source.webp` (AI-generated, per the
v0.2 HITL decision) — a green rotor-blade ring around a K on a
charcoal rounded square, rendered on a white canvas.

Derivation (all deterministic, re-runnable):
  1. Crop the white canvas away (bounding box of non-white pixels).
  2. Flood-fill the remaining white corner triangles (outside the
     rounded corners) with the sampled charcoal #1d1e22, then pad
     to an exact square on the same charcoal — the mark's interior
     is that charcoal, so square assets stay seamless.
  3. Resize (Lanczos) into the icon set + favicon.ico.
  4. Compose the lockups: mark + "Katalyst" set in Anybody
     (tools/Anybody.ttf, variable font at wght 700 / wdth 100).

Run: python3 derive.py   (requires Pillow)
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
SOURCE = HERE / 'katalyst-logo-source.webp'
FONT = HERE / 'tools' / 'Anybody.ttf'

CHARCOAL = (0x1D, 0x1E, 0x22)  # #1d1e22, sampled from the artwork
WHITE = (0xFF, 0xFF, 0xFF)
NEAR_WHITE = 248  # channels all >= this count as canvas white


def crop_artwork(img: Image.Image) -> Image.Image:
    gray = img.convert('L')
    mask = gray.point(lambda p: 0 if p >= NEAR_WHITE else 255)
    bbox = mask.getbbox()
    if bbox is None:
        raise SystemExit('no artwork found in source')
    pad = 6
    box = (
        max(0, bbox[0] - pad),
        max(0, bbox[1] - pad),
        min(img.width, bbox[2] + pad),
        min(img.height, bbox[3] + pad),
    )
    return img.crop(box)


def square_mark(img: Image.Image) -> Image.Image:
    work = img.convert('RGB')
    # One flood fill from a corner clears the whole connected white
    # frame outside the rounded square.
    ImageDraw.floodfill(work, (0, 0), CHARCOAL, thresh=12)
    side = max(work.width, work.height)
    canvas = Image.new('RGB', (side, side), CHARCOAL)
    canvas.paste(work, ((side - work.width) // 2, (side - work.height) // 2))
    return canvas


def save_resized(mark: Image.Image, name: str, size: int) -> None:
    mark.resize((size, size), Image.LANCZOS).save(HERE / name)
    print(f'{name}: {size}x{size}')


def lockup(mark: Image.Image, name: str, text_rgb, bg_rgb=None) -> None:
    height = 512
    mark_img = mark.resize((height, height), Image.LANCZOS)
    font = ImageFont.truetype(str(FONT), int(height * 0.52))
    try:
        font.set_variation_by_axes([700, 100])  # wght 700, wdth 100
    except Exception as exc:  # older Pillow: default instance is fine
        print(f'variation not set ({exc})')
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    bbox = probe.textbbox((0, 0), 'Katalyst', font=font)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    gap = int(height * 0.16)
    pad = int(height * 0.08) if bg_rgb is not None else 0
    width = height + gap + text_w + 2 * pad
    canvas_h = height + 2 * pad
    if bg_rgb is None:
        canvas = Image.new('RGBA', (width, canvas_h), (0, 0, 0, 0))
    else:
        canvas = Image.new('RGBA', (width, canvas_h), bg_rgb + (255,))
    canvas.paste(mark_img, (pad, pad))
    draw = ImageDraw.Draw(canvas)
    text_x = pad + height + gap
    text_y = pad + (height - text_h) // 2 - bbox[1]
    draw.text((text_x, text_y), 'Katalyst', font=font, fill=text_rgb + (255,))
    canvas.save(HERE / name)
    print(f'{name}: {width}x{canvas_h}')


BANNER_W, BANNER_H = 1200, 384
BANNER_PATH = HERE.parent.parent / 'docs' / 'assets' / 'banner.png'


def banner(mark: Image.Image) -> None:
    mark_h = 224
    mark_img = mark.resize((mark_h, mark_h), Image.LANCZOS)
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    size = 160
    while True:
        font = ImageFont.truetype(str(FONT), size)
        try:
            font.set_variation_by_axes([700, 100])  # wght 700, wdth 100
        except Exception as exc:  # older Pillow: default instance is fine
            print(f'variation not set ({exc})')
        bbox = probe.textbbox((0, 0), 'Katalyst', font=font)
        text_w = bbox[2] - bbox[0]
        gap = int(mark_h * 0.18)
        if mark_h + gap + text_w <= BANNER_W - 2 * 96 or size <= 8:
            break
        size -= 4
    text_h = bbox[3] - bbox[1]
    group_w = mark_h + gap + text_w
    group_x = (BANNER_W - group_w) // 2
    canvas = Image.new('RGB', (BANNER_W, BANNER_H), CHARCOAL)
    canvas.paste(mark_img, (group_x, (BANNER_H - mark_h) // 2))
    draw = ImageDraw.Draw(canvas)
    text_x = group_x + mark_h + gap
    text_y = (BANNER_H - text_h) // 2 - bbox[1]
    draw.text((text_x, text_y), 'Katalyst', font=font, fill=WHITE)
    BANNER_PATH.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(BANNER_PATH, optimize=True)
    print(f'{BANNER_PATH}: {BANNER_W}x{BANNER_H}')


def main() -> None:
    source = Image.open(SOURCE)
    print(f'source: {source.size[0]}x{source.size[1]}')
    mark = square_mark(crop_artwork(source))
    mark.save(HERE / 'mark-master.png')
    print(f'mark-master.png: {mark.size[0]}x{mark.size[1]}')
    save_resized(mark, 'icon-512.png', 512)
    save_resized(mark, 'icon-192.png', 192)
    save_resized(mark, 'apple-touch-icon.png', 180)
    save_resized(mark, 'favicon-32.png', 32)
    save_resized(mark, 'favicon-16.png', 16)
    mark.save(
        HERE / 'favicon.ico',
        sizes=[(16, 16), (32, 32), (48, 48)],
    )
    print('favicon.ico: 16/32/48')
    lockup(mark, 'lockup-light.png', CHARCOAL)
    lockup(mark, 'lockup-dark.png', WHITE)
    lockup(mark, 'lockup-on-charcoal.png', WHITE, bg_rgb=CHARCOAL)
    banner(mark)


if __name__ == '__main__':
    main()
