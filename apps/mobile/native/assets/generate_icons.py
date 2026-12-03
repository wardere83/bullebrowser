#!/usr/bin/env python3
"""Export native app icons from the existing BulleBrowser desktop artwork."""

from pathlib import Path

from PIL import Image
from PIL.PngImagePlugin import PngInfo


ASSET_DIRECTORY = Path(__file__).resolve().parent
REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
SOURCE = (
    REPOSITORY_ROOT
    / "apps/desktop/src/renderer/assets/bullebrowser-icon.png"
)
SIZES = (1024, 48, 72, 96, 144, 192)


def main() -> None:
    with Image.open(SOURCE) as original:
        if original.size != (512, 512):
            raise ValueError("Review changed source artwork before exporting native icons.")
        rgba = original.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
        source = Image.alpha_composite(background, rgba).convert("RGB")

    # Mark standard RGB without adding transparency or changing the artwork.
    metadata = PngInfo()
    metadata.add(b"sRGB", b"\x00")
    for size in SIZES:
        icon = source.resize((size, size), Image.Resampling.LANCZOS)
        destination = ASSET_DIRECTORY / f"icon-{size}.png"
        icon.save(destination, "PNG", optimize=True, pnginfo=metadata)
        print(f"{destination.relative_to(REPOSITORY_ROOT)}: {size} x {size}, RGB")


if __name__ == "__main__":
    main()
