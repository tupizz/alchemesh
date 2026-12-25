"""Writes the images of this folder: one picture in every kind of file that a texture can have.

python3 make.py   (Pillow, ImageMagick and cjpeg of libjpeg)

`render/look_tests.rs` has the same formula, and compares each file with it.
"""
import subprocess
from pathlib import Path

from PIL import Image

HERE = Path(__file__).parent
W, H = 45, 37


def colour(x: int, y: int) -> tuple[int, int, int]:
    square = 40 if (x // 5 + y // 7) % 2 else 0
    return 60 + 2 * x + square, 60 + 2 * y + square, 80 + x + y + square


picture = Image.new("RGB", (W, H))
picture.putdata([colour(x, y) for y in range(H) for x in range(W)])
grey = Image.new("L", (W, H))
grey.putdata([colour(x, y)[0] for y in range(H) for x in range(W)])
ppm, pgm = HERE / "picture.ppm", HERE / "grey.pgm"
picture.save(ppm)
grey.save(pgm)


def run(*command: object) -> None:
    subprocess.run([str(c) for c in command], check=True)


picture.save(HERE / "rgb.png", optimize=True)
grey.save(HERE / "grey.png")
two = Image.new("P", (W, H))
two.putpalette([200, 30, 40, 20, 90, 210])
two.putdata([(x // 5 + y // 7) % 2 for y in range(H) for x in range(W)])
two.save(HERE / "palette1.png", bits=1)
run("magick", ppm, "-interlace", "PNG", "-define", "png:color-type=6", HERE / "interlaced_rgba.png")
run("magick", ppm, "-depth", "16", "-define", "png:bit-depth=16", "-define", "png:color-type=2", HERE / "rgb16.png")
for name, *options in [
    ("baseline.jpg", "-sample", "1x1"),
    ("halved.jpg", "-sample", "2x2", "-restart", "2"),
    ("wide.jpg", "-sample", "2x1", "-optimize"),
    ("progressive.jpg", "-progressive", "-sample", "2x2"),
    ("plain_rgb.jpg", "-rgb"),
]:
    run("cjpeg", "-quality", "95", *options, "-outfile", HERE / name, ppm)
run("cjpeg", "-quality", "95", "-outfile", HERE / "grey.jpg", pgm)
ppm.unlink()
pgm.unlink()
