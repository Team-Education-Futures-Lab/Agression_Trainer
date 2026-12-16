# Pixel faces

Each voice clip in a scenario has an **aggression level** (1–4), set in the
admin panel. The level picks the face GIF (see `../../faceVideos.ts`). The GIF
loops while the voice clip plays, then freezes.

| Level | Name    | Face GIF                |
|-------|---------|-------------------------|
| 1 (calmest) | Neutral | `Animation2-dither.gif` |
| 2     | Angry   | `Animation3-dither.gif` |
| 3     | Furious | `Animation1-dither.gif` |
| 4 (most aggressive) | Livid | `Animation4-dither.gif` |

The voice clips themselves come from the scenario database. The `.mp3` voice
clips in this folder are only used as sample data by the dev page preview.
