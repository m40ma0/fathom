# Asset licences

## Shipped files

The walk scene prefers a self-hosted Quaternius humanoid GLB with CC0 idle and walk clips. If either model or animation loading fails, the procedural human and gait remain visible. Human-scale figures, item props and the contact-shadow fallback use procedural geometry. Footstep, plastic-rustle and shoreline-wave samples are self-hosted CC0 Freesound previews; synthesized steps and wind remain as local fallbacks.

Poly Haven's CC0 HDRIs and 1K surface maps are loaded from this manifest. They add environment lighting and surface detail; the scene retains its procedural sky and ground if an asset fails to load.

When an asset file is added under `apps/web/public/assets`, add its exact repository path, source URL, licence, and retrieval date to the file table below. The CI asset guard checks every file under that directory against this table.

## File manifest

| Repository path | Source URL | Licence | Retrieved |
|---|---|---|---|
| `apps/web/public/assets/quaternius-human.glb` | [Quaternius Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html); [GLB export provenance](https://github.com/programasweights/avatar/blob/main/ASSETS.md) | CC0 1.0 (Quaternius source character) | 2026-12-08 |
| `apps/web/public/assets/quaternius-walk-idle.glb` | [Quaternius Universal Animation Library](https://quaternius.itch.io/universal-animation-library) — extracted `Walk_Loop` and `Idle_Loop` clips | CC0 1.0 (Quaternius) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/cloud_layers_1k.hdr` | [Cloud Layers](https://polyhaven.com/a/cloud_layers) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/qwantani_puresky_1k.hdr` | [Qwantani (Pure Sky)](https://polyhaven.com/a/qwantani_puresky) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_diff_1k.jpg` | [Sand 01 diffuse](https://polyhaven.com/a/sand_01) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_nor_gl_1k.jpg` | [Sand 01 OpenGL normal](https://polyhaven.com/a/sand_01) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_rough_1k.jpg` | [Sand 01 roughness](https://polyhaven.com/a/sand_01) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_diff_1k.jpg` | [Rock Ground diffuse](https://polyhaven.com/a/rock_ground) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_nor_gl_1k.jpg` | [Rock Ground OpenGL normal](https://polyhaven.com/a/rock_ground) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_rough_1k.jpg` | [Rock Ground roughness](https://polyhaven.com/a/rock_ground) | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_diff_512.jpg` | [Sand 01 diffuse](https://polyhaven.com/a/sand_01), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_nor_gl_512.jpg` | [Sand 01 OpenGL normal](https://polyhaven.com/a/sand_01), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/sand_01_rough_512.jpg` | [Sand 01 roughness](https://polyhaven.com/a/sand_01), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_diff_512.jpg` | [Rock Ground diffuse](https://polyhaven.com/a/rock_ground), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_nor_gl_512.jpg` | [Rock Ground OpenGL normal](https://polyhaven.com/a/rock_ground), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/polyhaven/rock_ground_rough_512.jpg` | [Rock Ground roughness](https://polyhaven.com/a/rock_ground), locally downsampled 1K source | CC0 1.0 (Poly Haven) | 2026-12-09 |
| `apps/web/public/assets/audio/freesound-gravel-footsteps.mp3` | [Hiking Boot Footsteps on Gravel by Fission9](https://freesound.org/people/Fission9/sounds/521588/) — self-hosted high-quality preview | CC0 1.0 (Freesound) | 2026-12-09 |
| `apps/web/public/assets/audio/freesound-plastic-crumple.mp3` | [Crumpling Plastic by OwlStorm](https://freesound.org/people/OwlStorm/sounds/151216/) — self-hosted high-quality preview | CC0 1.0 (Freesound) | 2026-12-09 |
| `apps/web/public/assets/audio/freesound-ocean-wave.mp3` | [Ocean Wave by qubodup](https://freesound.org/people/qubodup/sounds/442944/) — self-hosted high-quality preview | CC0 1.0 (Freesound) | 2026-12-09 |
