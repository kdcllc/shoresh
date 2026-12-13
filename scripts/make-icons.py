"""Draw the PWA icons (public/icons/*.png). Run: python3 scripts/make-icons.py

The word on the icon is שרש (shoresh, "root"). It reads the same in both
directions, so it needs no bidi shaping in Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
OLIVE, CREAM, GOLD = (70, 88, 42), (245, 238, 225), (242, 207, 126)


def draw(size: int, maskable: bool) -> Image.Image:
    img = Image.new("RGB" if maskable else "RGBA", (size, size), OLIVE if maskable else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if not maskable:
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size // 5, fill=OLIVE)
    scale = 0.62 if maskable else 0.8  # maskable keeps the art inside the safe zone
    font = ImageFont.truetype(FONT, int(size * 0.36 * scale))
    text = "שרש"
    box = d.textbbox((0, 0), text, font=font)
    w, h = box[2] - box[0], box[3] - box[1]
    d.text(((size - w) / 2 - box[0], size * 0.46 - h / 2 - box[1]), text, font=font, fill=CREAM)
    y = size * (0.5 + 0.2 * scale)
    half = size * 0.22 * scale
    d.arc([size / 2 - half, y - half * 0.6, size / 2 + half, y + half * 0.4], 20, 160, fill=GOLD, width=max(2, size // 28))
    return img


OUT.mkdir(parents=True, exist_ok=True)
draw(192, False).save(OUT / "icon-192.png")
draw(512, False).save(OUT / "icon-512.png")
draw(512, True).save(OUT / "icon-512-maskable.png")
draw(180, True).save(OUT / "apple-touch-icon.png")
print("icons written to", OUT)
