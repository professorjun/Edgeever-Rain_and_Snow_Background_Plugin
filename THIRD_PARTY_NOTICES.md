# Third-Party Notices

This plugin adapts the Snell-Descartes bezel refraction profile, analytic
rounded-rectangle signed distance field, 9-slice displacement map generation,
and stored PNG encoding from:

1. **glassy-liquid** (MIT License)
   - https://github.com/9und30/glassy-liquid/tree/2361eb1f03979703db988180028ccc6d5fc23fe5
   - Copyright (c) 2026 thirtynine

2. **liquid-glass-react** (MIT License)
   - https://github.com/rdev/liquid-glass-react/tree/ac48eab18d1f7f444ae30002d240cae29c863a21

3. **liquid-glass** (MIT License)
   - https://github.com/shuding/liquid-glass/tree/a2d2e847f793430e3409a52927af815a23f4d372

Design Specification Reference:
- StyleKit Liquid Glass: https://www.stylekit.top/api/design/liquid-glass/design.md?locale=zh

Raindrop Merge Engine (`src/raindrop-merge-engine.ts`):
- Original MIT-licensed HTML5 Canvas 2D implementation. Zero external dependencies, zero GPL code.

Adaptive Backdrop Luminance & Glass Edge Physics (`src/backdrop-adapt.ts`, `src/styles.css`):
- Adapted from **bilalgursen/liquid-glass** (MIT License): https://github.com/bilalgursen/liquid-glass
- Adaptive sampling algorithm originally from **unzoid/liquid-glass** (MIT License): https://github.com/unzoid/liquid-glass
