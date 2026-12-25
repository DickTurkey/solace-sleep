"""The two pictures of the Windows installer, made from the icon. Runs in the build, needs pillow."""
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parents[1]
icon = Image.open(root / "public/icons/icon-512.png").convert("RGBA")


def picture(name, size, icon_size):
    page = Image.new("RGB", size, (15, 17, 20))
    small = icon.resize((icon_size, icon_size), Image.LANCZOS)
    page.paste(small, ((size[0] - icon_size) // 2, (size[1] - icon_size) // 2), small)
    page.save(root / "hub" / name)


picture("wizard.bmp", (328, 628), 200)
picture("wizard_small.bmp", (110, 116), 96)
