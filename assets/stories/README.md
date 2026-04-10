# `assets/stories/` — Story Manager library

JSON files here are **saved stories** (bundles): `touchStoryBundleVersion`, basemap envelope, embedded home + toolbar copies. They are **not** loaded as individual toolbar presets.

| Location | Purpose |
|----------|---------|
| **`assets/presets/`** | **`_home.json`**, **`_slots.json`**, and toolbar presets. See **`assets/presets/README.md`**. |
| **`assets/presetsfromstories/`** | Presets created when you **Load** a story (before promoting to main library). |
| **`assets/stories/`** (this folder) | Story Manager **Create / Import** bundle files only. |

Old **`assets/story-bundles/`** files are moved here on server start when possible. Stray **preset** JSON left in this folder is moved to **`assets/presets/`** automatically.

---

## Reference: single preset JSON shape (files belong in `assets/presets/`)

Each toolbar preset `.json` is a complete broadcast “scene” — one click loads the full
map state: basemap, zoom/position, country fills, and on-map markers.

## Format

```json
{
  "id":          "unique_id",
  "name":        "Display Name",
  "description": "Optional subtitle shown in panel",
  "order":       1,

  "basemap": "dark",

  "view": {
    "lat":  35.0,
    "lng":  45.0,
    "zoom": 5,
    "animate": true
  },

  "fills": [
    { "iso": "ISR", "name": "Israel",  "color": "#E53935" },
    { "iso": "IRN", "name": "Iran",    "color": "#1565C0" },
    { "iso": "IRQ", "name": "Iraq",    "color": "#795548" }
  ],

  "markers": [
    {
      "id":          "m1",
      "name":        "Natanz",
      "lat":         33.722,
      "lng":         51.726,
      "type":        "target",
      "color":       "#E53935",
      "description": "Main uranium enrichment facility"
    }
  ]
}
```

## Fields

| Field | Required | Description |
|---|---|---|
| `id` | yes | Unique identifier (no spaces) |
| `name` | yes | Button label in panel |
| `description` | no | Subtitle / tooltip |
| `order` | no | Sort order (lower = first) |
| `basemap` | no | `dark` / `light` / `satellite` |
| `view.lat/lng` | no | Map centre coordinates |
| `view.zoom` | no | Zoom level |
| `view.animate` | no | Fly animation (default true) |
| `fills` | no | Array of country fills |
| `fills[].iso` | yes | ISO 3166-1 alpha-3 code |
| `fills[].color` | yes | Hex fill color |
| `markers` | no | Array of on-map markers |
| `markers[].type` | no | `target` `hospital` `base` `airport` `checkpoint` etc |

## Tips

- `fills` are cumulative — you can combine multiple fill colors on the same map
- `markers` use the same icon system as the POI layer (custom SVGs from `assets/pois/icons/`)
- To only change the view without fills, omit the `fills` array
- To layer on top of existing fills, set `"append": true` at the top level
