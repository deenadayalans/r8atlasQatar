# Random test presets (`generate-random-presets.js`)

This script writes valid TOUCH scene JSON files under `assets/presets/` so you can stress-test fills, markers, zoom, and slot buttons without hand-authoring each preset.

## Requirements

- Node 20+ (see `package.json`).
- After running, **refresh the browser** (or wait for the next stories list load) so Scene Maker / P-buttons see new files.

## Quick start

```bash
npm run gen-presets
```

Same as:

```bash
node scripts/generate-random-presets.js --basemap=basemap --zoom=mix --count=4
```

## Command-line options

| Option | Description |
|--------|-------------|
| **`--count=N`** | How many preset JSON files to create (0–24). Default `4`. Use **`0` only with `--reset-slots`** (slots reset only, no new files). |
| **`--basemap=TYPE`** | Every generated preset uses the same basemap: **`basemap`** (custom/vector style) or **`satellite`**. Default **`basemap`**. No random mixing. |
| **`--zoom=MODE`** | Scene scale + geography. Default **`mix`** (cycles **world → region → pair → single → city → building**). See [Camera & scene modes](#camera--scene-modes). |
| **`--clean`** | Before writing, delete existing files matching **`{prefix}_*.json`** in `assets/stories/`. |
| **`--delete-only`** | Only delete those matching files; **does not** create new presets (`--count` is ignored). |
| **`--reset-slots`** | With **`--delete-only`**: after deletes, reset `assets/presets/_slots.json` to **4 empty** slots (P1–P4 unassigned). With **`--count=0`** and **without** `--delete-only`: **only** reset `_slots.json`, then exit. |
| **Slots** | **By default**, after generation, **`_slots.json`** is rewritten so **P1 … Pmin(N,12)** point at the **new** presets in file order. Pass **`--no-update-slots`** to leave slot assignments alone. **`--update-slots`** is still accepted (redundant when slots update is already on). |
| **`--prefix=ID`** | Filename and story `id` prefix (safe characters only). Default **`testrand`**. Files look like `testrand_<suffix>.json`. |
| **`-h` / `--help`** | Print built-in help. |

### Extra ideas (not separate flags today)

- **Reproducibility:** run twice without `--clean` to accumulate more presets under the same prefix (new timestamp suffix each run).
- **Narrow testing:** use **`--zoom=building`** or **`--zoom=city`** for one scale only.
- **Satellite-only batch:** `--basemap=satellite --clean --count=8`.

## JSON shape (like `assets/stories/*.json`)

Generated files follow the same general layout as hand-made scenes such as **`ind_mn4lg3yg.json`**, **`pak_mn4li7wl.json`**, **`home_mn22rj9n.json`**, **`uaelabel_mn22h27x.json`**:

- **`order`**: **90**, **`description`**: empty string, **`newsStyleAmount`**: **82** (same as those examples).
- **`labels`**: basemap country/capital/city toggles **off**, empty **`countryPicks`** / **`cityPicks`**.
- **`showBorders`**: usually **true** (small chance **false**).
- **Fills**: **`showCountryBorders`** usually **false**; **opacity** often high (~0.78–0.94) like saved scenes; **colours** often drawn from the same palette as those files (**`#e53935`**, **`#34e589`**, etc.) mixed with random hex.
- **`name`**: short labels such as **`IN`**, **`IN+PK`**, city name for **city** mode, **`Bldg Dubai`** for **building** mode (not `Random …`).

Marker / label **style defaults** in the script still match Scene Maker built-ins unless you edit them in the JSON after generation.

## Labels (basemap vs fill layer)

Generated presets **turn off** basemap **country, capital, and city** vector layers (`labels.showCountry`, `showCapitals`, `showCities` = false) so you do not get the whole-world name stack on satellite/vector.

- **Country fills** use **`showLabel` on by default** (~94% true); a few presets omit the pill for variety.
- **Fill-layer names** (country + city discs) respect **`map.minZoomForFillLabels`** in **`src/js/config.js`** (default **2**), so they stay visible at world zoom. Basemap names still use **`minZoomForLabels`** (default **4**).
- **City / capital names** on the map come from **`cityFills`**: for each filled country, the script picks from **`PLACES_BY_ISO`** (capital + sometimes a second city).
- **Markers** (icons + text) are separate scene annotations. The **custom map labels** checkbox in the UI is not stored in these JSON files.

## Camera & scene modes

Each preset uses a **scene mode** (especially with **`--zoom=mix`**) so geography and zoom change together—not every file is a world view.

| Mode | Geography | Camera |
|------|-----------|--------|
| **`world`** | 5–7 random countries | Global / multi-continent fit |
| **`region`** | 2–4 countries from one **`REGION_GROUPS`** pool | Tight bbox on that region |
| **`pair`** | Exactly two countries from the same region | Two-country framing |
| **`single`** | One country | Country-scale (zoomed in on that territory) |
| **`label_band`** | One country | Zoom capped near **`minZoomForLabels`** (basemap threshold testing); use **`--zoom=labels`** (legacy) |
| **`city`** | Host country fill(s) + one **`CITIES`** entry as a city fill | ~9.5–13 |
| **`building`** | Optional host country fill; markers **`building`** (+ sometimes **`location`/`target`**) | ~17–19 (block / campus scale) |

**`--zoom=mix`** cycles **`world → region → pair → single → city → building`** across generated indices.

Legacy aliases: **`far` → world**, **`country` → region**, **`labels` → label_band**.

For **`world`**, **`region`**, **`pair`**, **`single`**, and **`city`**, center and zoom come from **`fitViewToFills`** (padded bbox of country centroids + city fills), then mode-specific tweaks apply.

## Delete generated presets

Generated files are always named **`{prefix}_*.json`**. They are **not** the same as hand-made stories like `australia_….json` unless you used that prefix.

**Delete all matching a prefix:**

```bash
node scripts/generate-random-presets.js --delete-only --prefix=testrand
```

**Also clear P1–P4 assignments** (reset `_slots.json`):

```bash
node scripts/generate-random-presets.js --delete-only --prefix=testrand --reset-slots
```

**Reset slots only** (no file deletes, no new presets):

```bash
node scripts/generate-random-presets.js --reset-slots --count=0
```

## Assign presets to slots

1. **While generating:** add **`--update-slots`** (up to **12** slots from the first 12 new files):

   ```bash
   npm run gen-presets -- --count=4 --update-slots --basemap=basemap
   ```

2. **In the app:** Scene Maker → each slot row → **▾** → pick a story from the library.

3. **Manual:** edit `assets/presets/_slots.json`; `storyId` must match the story’s `id` (and the `.json` basename).

## npm scripts

| Script | Equivalent |
|--------|------------|
| `npm run gen-presets` | `node scripts/generate-random-presets.js` (default **basemap**, **mix** zoom, **4** files). |
| `npm run gen-presets:slots` | Same as **`--count=4 --clean`** (still updates **`_slots.json`** by default; wipes prior **`{prefix}_*.json`** first). |

Example with flags:

```bash
npm run gen-presets -- --basemap=satellite --zoom=mix --count=6 --clean --update-slots
```
