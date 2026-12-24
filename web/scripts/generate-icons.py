"""Generates PWA icons from public/logo.jpeg using Pillow.

Usage: python scripts/generate-icons.py   (run from web/)
"""
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "logo.jpeg"
OUT = ROOT / "public" / "icons"
BG = (0x14, 0x20, 0x1D, 255)  # --bg from theme.css


def rounded(img: Image.Image, radius_ratio: float = 0.22) -> Image.Image:
    mask = Image.new("L", img.size, 0)
    from PIL import ImageDraw

    draw = ImageDraw.Draw(mask)
    r = int(min(img.size) * radius_ratio)
    draw.rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], radius=r, fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    logo = ImageOps.mirror(Image.open(SRC).convert("RGBA"))

    # Standard icons: rounded corners, full bleed.
    for name, size in [("icon-192.png", 192), ("icon-512.png", 512)]:
        img = logo.resize((size, size), Image.LANCZOS)
        rounded(img).save(OUT / name)
        print(f"wrote {name}")

    # Maskable: logo shrunk into the safe zone (~80%) on the brand background.
    maskable = Image.new("RGBA", (512, 512), BG)
    inner = int(512 * 0.8)
    mark = logo.resize((inner, inner), Image.LANCZOS)
    maskable.paste(mark, ((512 - inner) // 2, (512 - inner) // 2), mark)
    maskable.save(OUT / "icon-maskable-512.png")
    print("wrote icon-maskable-512.png")

    # favicon + apple touch icon (square, no rounding).
    logo.resize((32, 32), Image.LANCZOS).convert("RGB").save(OUT / "favicon-32.png")
    logo.resize((180, 180), Image.LANCZOS).convert("RGB").save(
        OUT / "apple-touch-icon.png"
    )
    print("wrote favicon-32.png, apple-touch-icon.png")


if __name__ == "__main__":
    main()
