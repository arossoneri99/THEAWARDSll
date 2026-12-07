# Visual parity fixtures (catalog 2026.12.0)

Six fictional avatar records (`fixtures/kit_fixture_NN.json`, also as one portable envelope
`fixtures/all.awards-avatars.json`) and what the Program's assembler makes of them (`renders/`, listed in `parity.json`).
Render the same records with the website's renderer in the same studio and compare: silhouette, hair / headwear fit,
face proportions, brow / beard paint and colours should match; small shading differences between engines are expected.

## The studio (exactly what `tools/v41/kit_render.gd` sets up)
* Character at the origin, feet on y = 0, facing +Z, scaled to its height. **A-pose**: bones `LeftArm` / `RightArm`
  rotated 62° downward about the +Z axis from the rest T-pose; nothing else posed; all expression targets 0
  (`*_head_front_smile.png`: target `smile` = 1.0).
* Lights (directional, white, no shadows): key travelling (−0.45, −0.55, −0.70) energy 1.6 · fill (0.60, −0.20, −0.75)
  energy 0.5 · rim (0.20, −0.40, 0.90) energy 0.8 · ambient #8a8f99 × 0.6 · no environment reflections.
* Linear tone mapping, exposure 1, sRGB output, transparent background, MSAA 4×.
* Cameras, h = character height (m), vertical fov, looking at the target:

| view | position | target | fov | size |
|---|---|---|---|---|
| `body_front` | (0, 0.52 h, 4.40 · h / 1.75) | (0, 0.52 h, 0) | 24° | 720 × 1080 |
| `body_34` | the same, orbit turned 35° toward the character's left (+X) | | 24° | 720 × 1080 |
| `head_front` | (0, 0.925 h, 1.05 · h / 1.75) | (0, 0.925 h, 0) | 20° | 768 × 768 |
| `head_34` | the same, orbit turned 35° toward +X | | 20° | 768 × 768 |

Light energies are Godot units: a directional light of energy E adds E × (albedo / π) × max(N·L, 0) × π — i.e. a white
Lambert surface facing the key reads 1.6 before tone mapping (the skin uses a slightly wrapped Lambert).
The fixtures are test data (`twitchUserId` 9000000NN): not proof of any Twitch account.
