#!/usr/bin/env python3
"""Generate the macOS app icon from simple vector-like shapes."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)
SIZE = 1024

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

def rounded_gradient(box, radius, top, bottom):
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = box
    for y in range(y0, y1):
        t = (y - y0) / max(1, y1 - y0)
        color = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3)) + (255,)
        ld.line([(x0, y), (x1, y)], fill=color)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    base = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    base.paste(layer, (0, 0), mask)
    return base

outer = rounded_gradient((72, 72, 952, 952), 226, (24, 32, 48), (8, 11, 18))
img.alpha_composite(outer)

# faint ring highlight
ring = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
rd = ImageDraw.Draw(ring)
rd.rounded_rectangle((72, 72, 952, 952), radius=226, outline=(232, 195, 127, 46), width=3)
rd.rounded_rectangle((94, 94, 930, 930), radius=208, outline=(255, 255, 255, 16), width=1)
img.alpha_composite(ring)

gold = rounded_gradient((242, 242, 782, 782), 168, (247, 224, 174), (176, 128, 64))
img.alpha_composite(gold)

# inner shine
shine = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(shine)
sd.rounded_rectangle((242, 242, 782, 782), radius=168, outline=(255, 248, 226, 150), width=3)
img.alpha_composite(shine)

font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 318, index=11)
text = "智"
bbox = draw.textbbox((0, 0), text, font=font)
tw = bbox[2] - bbox[0]
th = bbox[3] - bbox[1]
tx = (SIZE - tw) / 2 - bbox[0]
ty = (SIZE - th) / 2 - bbox[1] - 8
draw.text((tx, ty), text, font=font, fill=(29, 20, 8, 255))

# small cap line
label_font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 34, index=7)
label = "ALPHA"
lb = draw.textbbox((0, 0), label, font=label_font)
lw = lb[2] - lb[0]
draw.text(((SIZE - lw) / 2 - lb[0], 720), label, font=label_font, fill=(29, 20, 8, 190))

img.save(ASSETS / "AppIcon-1024.png")

iconset = ASSETS / "AppIcon.iconset"
iconset.mkdir(exist_ok=True)
for size in [16, 32, 128, 256, 512]:
    resized = img.resize((size, size), Image.LANCZOS)
    resized.save(iconset / f"icon_{size}x{size}.png")
    resized2 = img.resize((size * 2, size * 2), Image.LANCZOS)
    resized2.save(iconset / f"icon_{size}x{size}@2x.png")

print("icon assets generated")
