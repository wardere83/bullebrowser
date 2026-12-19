# Native application icons

These PNGs use the existing BulleBrowser molecular/globe artwork from
`apps/desktop/src/renderer/assets/bullebrowser-icon.png`. The same source image
is also used at `apps/web/app/icon.png` and is imported by the desktop app's
`TopBar.tsx`.

Source SHA-256:
`30ae86fe34c7d6ed5019a6feaf9a06fccab26894c864524a0addbb7c54a996ca`

The source is a 512 × 512 raster image. Each native icon is resampled directly
from that original using Lanczos; the 1024 × 1024 iOS source is a 2× export of
the existing raster, not a new vector drawing. Original transparent pixels are
composited over black to provide a fully opaque icon. The original shape,
layout, grayscale colors and dark background are preserved. No text, extra
border or rounded-corner mask is added.

| File | Use | Size |
| --- | --- | --- |
| `icon-1024.png` | iOS source / App Store icon | 1024 × 1024 |
| `icon-48.png` | Android mdpi | 48 × 48 |
| `icon-72.png` | Android hdpi | 72 × 72 |
| `icon-96.png` | Android xhdpi | 96 × 96 |
| `icon-144.png` | Android xxhdpi | 144 × 144 |
| `icon-192.png` | Android xxxhdpi | 192 × 192 |

All exported icons are 8-bit RGB PNGs with an sRGB marker and no alpha channel
or transparency. `apps/mobile/scripts/prepare-native.mjs` copies these source
assets into the generated native projects.

To regenerate with Python 3 and Pillow installed, run from the repository root:

```sh
python apps/mobile/native/assets/generate_icons.py
```

The teal square-B SVG in `packages/brand-tokens/assets/logo.svg` is a different
existing mark and is not used by these exports.
