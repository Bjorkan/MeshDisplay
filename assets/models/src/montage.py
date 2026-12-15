"""Composite preview contact sheets (plain Python + PIL, no Blender).

Reads single renders from previews/ and previews/work/, writes:
  previews/sheet_<model>.png              front/rear/side/elevated (LOD0)
  previews/compare_<model>.png            LOD0 / LOD1 / LOD2 side by side
  previews/visibility_<model>_<bg>.png    3 LOD rows x 4 pixel-size columns
  previews/pair_<primary>_observer.png    primary + observer accessory
  previews/silhouette_<model>.png         black-on-white front silhouette
  previews/silhouettes.png                all four silhouettes in a row
  previews/overview.png                   all models x 4 views

Run:  python3 src/montage.py
"""

import os
from PIL import Image, ImageDraw

SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.normpath(os.path.join(SRC_DIR, os.pardir))
PREV_DIR = os.path.join(OUT_ROOT, "previews")
WORK_DIR = os.path.join(PREV_DIR, "work")

MODELS = ["repeater", "room_server", "companion", "observer"]
VIEWS = ["front", "rear", "side", "elevated"]
LODS = ["lod0", "lod1", "lod2"]
SIZES = [16, 32, 64, 128]
BGS = ["terrain", "urban", "night"]
BAR = 40


def label_bar(w, text):
    bar = Image.new("RGB", (w, BAR), (24, 25, 28))
    ImageDraw.Draw(bar).text((12, 12), text, fill=(255, 255, 255))
    return bar


# -- per-model LOD0 sheets ---------------------------------------------------
for m in MODELS:
    imgs = [Image.open(os.path.join(PREV_DIR, f"{m}_{v}.png")) for v in VIEWS]
    w, h = imgs[0].size
    sheet = Image.new("RGB", (w * 4, h + BAR), (24, 25, 28))
    d = ImageDraw.Draw(sheet)
    for i, (im, v) in enumerate(zip(imgs, VIEWS)):
        sheet.paste(im, (i * w, BAR))
        d.text((i * w + 12, 12), f"{m} - {v}", fill=(255, 255, 255))
    sheet.save(os.path.join(PREV_DIR, f"sheet_{m}.png"))
print("sheets done")

# -- overview: 4 models x 4 views ---------------------------------------------
th = 300
grid = Image.new("RGB", (th * 4, (th + 28) * 4 + 10), (24, 25, 28))
d = ImageDraw.Draw(grid)
y = 0
for m in MODELS:
    d.text((10, y + 6), m, fill=(255, 255, 255))
    y += 28
    for j, v in enumerate(VIEWS):
        im = Image.open(os.path.join(PREV_DIR, f"{m}_{v}.png")).resize((th, th))
        grid.paste(im, (j * th, y))
    y += th
grid.save(os.path.join(PREV_DIR, "overview.png"))
print("overview done")

# -- LOD comparison strips -----------------------------------------------------
for m in MODELS:
    panels = [
        Image.open(os.path.join(WORK_DIR, f"compare_{m}_{lod}.png")) for lod in LODS
    ]
    w, h = panels[0].size
    strip = Image.new("RGB", (w * 3, h + BAR), (24, 25, 28))
    d = ImageDraw.Draw(strip)
    for i, (im, lod) in enumerate(zip(panels, LODS)):
        strip.paste(im, (i * w, BAR))
        d.text((i * w + 12, 12), f"{m} - {lod}", fill=(255, 255, 255))
    strip.save(os.path.join(PREV_DIR, f"compare_{m}.png"))
print("compare strips done")

# -- visibility grids -----------------------------------------------------------
for m in MODELS:
    for bg in BGS:
        cell = 192
        grid_w = cell * len(SIZES)
        grid = Image.new("RGB", (grid_w, BAR + 3 * (BAR // 2 + cell)), (24, 25, 28))
        grid.paste(label_bar(grid_w, f"{m} on {bg}"), (0, 0))
        y = BAR
        d = ImageDraw.Draw(grid)
        for lod in LODS:
            d.text((10, y + 4), lod, fill=(255, 255, 255))
            y += BAR // 2
            for j, px in enumerate(SIZES):
                im = Image.open(os.path.join(WORK_DIR, f"vis_{m}_{bg}_{lod}_{px}.png"))
                grid.paste(im.resize((cell, cell)), (j * cell, y))
                d.text((j * cell + 8, y + cell - 18), f"{px}px", fill=(255, 255, 255))
            y += cell
        grid.save(os.path.join(PREV_DIR, f"visibility_{m}_{bg}.png"))
print("visibility grids done")

# -- pairs + silhouettes ---------------------------------------------------------
for m in ["repeater", "room_server", "companion"]:
    im = Image.open(os.path.join(WORK_DIR, f"pair_{m}_observer.png"))
    w, h = im.size
    sheet = Image.new("RGB", (w, h + BAR), (24, 25, 28))
    sheet.paste(label_bar(w, f"{m} + observer"), (0, 0))
    sheet.paste(im, (0, BAR))
    sheet.save(os.path.join(PREV_DIR, f"pair_{m}_observer.png"))
print("pairs done")

sil = [Image.open(os.path.join(WORK_DIR, f"silhouette_{m}.png")) for m in MODELS]
w, h = sil[0].size
sheet = Image.new("RGB", (w * 4, h + BAR), (24, 25, 28))
d = ImageDraw.Draw(sheet)
for i, (im, m) in enumerate(zip(sil, MODELS)):
    sheet.paste(im, (i * w, BAR))
    d.text((i * w + 12, 12), m, fill=(255, 255, 255))
sheet.save(os.path.join(PREV_DIR, "silhouettes.png"))
for im, m in zip(sil, MODELS):
    im.save(os.path.join(PREV_DIR, f"silhouette_{m}.png"))
print("silhouettes done")
