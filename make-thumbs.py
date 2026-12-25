"""Builds the small gallery previews in oldmaps/thumbs/ (needs: pip install pillow).

Run it again after adding or replacing a map in oldmaps/ and updating 3MapsJson.json:
    python make-thumbs.py
A map without an up-to-date preview still works; the page just loads the full image.
"""
import json
from pathlib import Path
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent
SRC, OUT = ROOT / "oldmaps", ROOT / "oldmaps" / "thumbs"
MAX_WIDTH = 900

OUT.mkdir(exist_ok=True)
index = {}
for entry in json.loads((ROOT / "3MapsJson.json").read_text(encoding="utf-8")).values():
    path = SRC / entry["filename"]
    if not path.exists():
        print("missing:", path.name)
        continue
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        w, h = im.size
        im = im.convert("RGB")
        im.thumbnail((MAX_WIDTH, MAX_WIDTH * 4), Image.LANCZOS)
        im.save(OUT / (path.stem + ".webp"), quality=76, method=6)
    index[path.name] = {"thumb": path.stem + ".webp", "w": w, "h": h, "size": path.stat().st_size}
(OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(index), "previews written")
