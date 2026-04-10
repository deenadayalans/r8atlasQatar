# Local Vector Tiles (Self-Hosted)

This project can render basemaps from self-hosted vector tiles so sea/land tint is applied directly in the basemap style (no pan-time overlay lag).

## 1) Prepare local tile data

Create a local folder and add vector data:

- Path: `tileserver/`
- Add one or more `.mbtiles` files (OpenMapTiles-compatible)

Example:

- `tileserver/world.mbtiles`

## 2) Start tile server

From repo root:

```bash
docker compose -f docker-compose.tiles.yml up -d
```

Server endpoint:

- `http://localhost:8080`

Typical default style URL from `tileserver-gl`:

- `http://localhost:8080/styles/basic/style.json`

## 3) Wire app config

Edit `src/js/config.js` under `countryHighlights`:

```js
countryHighlights: {
  localVectorEnabled: true,
  localVectorStyles: {
    dark: "http://localhost:8080/styles/basic/style.json",
    light: "http://localhost:8080/styles/basic/style.json",
    satellite: "http://localhost:8080/styles/basic/style.json"
  },
  mapboxToken: "",
  // ...
}
```

Notes:

- If a local style URL is present for the selected basemap, local vector is used first.
- If local vector is unavailable, app falls back to Mapbox vector (if token exists), then raster.

## 4) Verify

- Open app, switch basemap to Dark/Light/Sat.
- Change sea/land tint sliders in Scene Maker.
- Pan/zoom: tint should stay stable with no overlay lag.

## Optional

- To force old raster behavior: set `map.preferVectorBasemapForTint` to `false` in `src/js/config.js`.
