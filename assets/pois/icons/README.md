# POI Custom Icons

Drop any image file here and reference it by filename stem in your POI JSON.

## Supported formats
`.svg`, `.png`, `.webp`, `.jpg`

## How it works

The server scans this folder and the app automatically uses any file whose
**stem name** (filename without extension) matches the `"type"` or `"icon"`
field in your POI location entry.

### Example — using the type field

File: `hospital.svg`  
JSON: `{ "type": "hospital", ... }` → automatically shows your hospital.svg

### Example — using the icon field (override type icon)

File: `bunker.png`  
JSON: `{ "type": "target", "icon": "bunker", ... }` → shows bunker.png

### Example — per-location custom icon, different from type

File: `un-logo.svg`  
JSON: `{ "type": "checkpoint", "icon": "un-logo", ... }` → shows un-logo.svg

## Lookup priority

1. `loc.icon` is a full URL (http/https) → used directly
2. `loc.icon` stem matches a file here → your file
3. `loc.type` stem matches a file here → your file
4. `loc.icon` matches a built-in SVG type → built-in icon
5. `loc.type` matches a built-in SVG type → built-in icon
6. `loc.icon` is an emoji (≤2 chars) → emoji badge
7. Fallback: plain colored circle

## Built-in type names (no file needed)

`airport`, `hospital`, `base`, `military`, `port`, `checkpoint`, `crossing`,
`fire`, `target`, `location`, `building`, `refugee`, `camp`, `explosion`
