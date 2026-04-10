# Story / Scene workflow — handoff for new repo & agents

Paste this into your new repository (e.g. `docs/AGENT_CONTEXT.md` or your project wiki) so future chat sessions understand how stories, scenes, save, delete, and drafts work in TOUCH.

---

## Storage modes

- **File mode**: Stories are JSON under `assets/stories/*.json`; scenes live under `assets/scenes/<storyId>/*.json`. HTTP routes under `/api/story-bundles/...`.
- **PostgreSQL mode** (“broadcasts”): Stories and scenes are rows; HTTP under `/api/broadcasts/...`. Client uses `window.touchBroadcastApi` when `TOUCH_CONFIG.stories.postgresMode` is on.

The UI (`story-bundle-manager.js`, Scene Maker in `app.js`) branches on `_postgresStoryMode()` / `__touchStoriesUseDatabase`.

---

## Global client state (important)

| Variable | Role |
|----------|------|
| `window.__touchActiveStoryId` | Active story (file mode uses `localStorage` too). |
| `window.__touchActiveBroadcastId` | Active story id in DB mode (often same logical story). |
| `window.__touchStorySceneEdit` | `{ storyId, sceneId, storyName, sceneName }` when editing a concrete scene from the library. |
| `window.__touchDeletedSceneDraft` | Set when the **active** scene is deleted from Story Manager but the **map is kept** as a draft. Shape: `{ storyId, previousSceneId, previousSceneName }`. Cleared when user picks another story/scene or completes Save as…. |
| `window.__touchStoryVisibleSlots` | Max quick slots for active story (from config). |

---

## Story rename

- **File**: `PATCH /api/story-bundles/:id` with `{ "name": "..." }`. Server validates name, rejects duplicate display names (case-insensitive) across stories, updates `name` + `updatedAt`; **does not** change `id` / filename. Helper: `fileStoryDisplayNameTaken` in `server.js`.
- **DB**: `PATCH /api/broadcasts/:id` with `name`; `lib/touch-db.js` rejects if another story for the same user already has that name (normalized).
- **UI**: Double-click `.scene-story-bundle-row__name` in Story Manager → inline rename (mirrors scene rename). `story-bundle-manager.js`; styles in `main.css` (hover underline, `cursor: text`, edit input class).

---

## New story → first scene `Scene1`

- After **New story…** succeeds (file or DB), **no** confirmation dialog and **no** scene name prompt.
- Automatically creates the first scene named **`Scene1`**, using **`buildStoryPayload('Scene1', '')`** when possible (current map); else `buildFreshEmptyStoryPayload('Scene1')`.
- Then activates the story, assigns slot if applicable, opens the new scene, refreshes list. Hook `_openSceneByIdsHook` is set when the story list mounts.
- Implementation: `_offerFirstSceneAfterStoryCreate` inside `story-bundle-manager.js` `init()`.

---

## Save as… (Scene Maker) — scene path vs preset path

- **Problem solved**: Save as used to require `__touchStorySceneEdit.storyId`. If the user had only **set active story** (no scene row context), the UI looked like “new scene” but fell through to the **legacy preset** path and nothing saved into the story.
- **Fix** (`app.js`, `_pmShowSaveModal`): `implicitStoryIdForSave` = `sceneCtx.storyId` **or** `__touchActiveBroadcastId` **or** `__touchActiveStoryId` **or** (when in draft-after-delete) `__touchDeletedSceneDraft.storyId`. `sceneSaveAsMode` and `canSaveSceneDirect` logic use this so **createScene** runs when a story is active even with zero scenes in context.
- `buildStoryPayload(name, '')` for **new** scene rows (no existing scene id).

---

## Add Scene — “copy current map vs empty” modal

- Modal `_shouldCreateSceneFromCurrentMap()` in `story-bundle-manager.js` (“Add scene from current map state? …”).
- **Only shown when the story already has at least one scene** (`_shouldCreateSceneFromCurrentMapIfStoryHasScenes(existingCount)` uses `_canCreateSceneForStory(...).count`).
- **First scene in a story** (count 0): **no** modal; always uses current map via `buildStoryPayload` (same idea as auto `Scene1`).

---

## Deleting the **active** scene from Story Manager

### Intended UX (current)

- **Do not** clear the map (user may have deleted by mistake or still want the work).
- **Detach** the deleted scene id from Story Manager so PATCH/save does not target a missing row: `storyManager.detachActiveScenePreserveMap()` — clears `_activeId` and fingerprint **only**; does **not** call `clearStory()` (which would wipe markers/draft state tied to preset flow).
- Set **`window.__touchDeletedSceneDraft`** with `storyId`, `previousSceneId`, `previousSceneName`.
- Clear `__touchStorySceneEdit`; call `app._markSceneDirty(true)`; `app.refreshStorySceneSelectors()`; refresh save bar and chip.
- **Save**: disabled; caption **“Draft — Save as… only”**. **Save as…** enabled (subject to `canWritePresets`).
- **Scene dropdown**: first option **“Draft — scene removed (use Save as…)”** with `value=""` for that story; `__touchStorySceneEdit` holds `storyId` with empty `sceneId`.
- **Primary save** (`_pmHandlePrimarySaveAction`): if `hasDeletedSceneDraft`, flash message and return (no overwrite).
- **Save as** success: clear `__touchDeletedSceneDraft` (in modal success path).
- Switching **story** or selecting a **real scene** in dropdown clears the draft.

### Files

- `story-manager.js`: `detachActiveScenePreserveMap`.
- `story-bundle-manager.js`: `delete-confirm` handler (scene row), sets draft + detach + notifications (not `_resetMapAfterActiveSceneDeleted` for this path).
- `app.js`: `refreshStorySceneSelectors`, `syncStorySceneSelectors` draft branch, `updateSceneMakerSaveBar`, `_pmHandlePrimarySaveAction`, `_updateStorySceneActiveIndicator`, `_refreshStorySceneActiveIndicatorFromSource`, `implicitStoryIdForSave`, story/scene `change` listeners clear draft.

### Note

- `_resetMapAfterActiveSceneDeleted` still exists for other scenarios / API export; **active scene delete from Story Manager** uses the **draft** path above, not an immediate full map reset.

---

## Key files (quick index)

| Area | Files |
|------|--------|
| Story list UI + create/rename/delete/order | `src/js/modules/story-bundle-manager.js` |
| Scene save bar, save modal, selectors, draft UX | `src/js/app.js` |
| Payload build, `getActiveId`, detach | `src/js/modules/story-manager.js` |
| File story PATCH + duplicate name | `server.js` (`handleStoryBundlePatchFile`, `fileStoryDisplayNameTaken`) |
| DB story PATCH + duplicate name | `lib/touch-db.js` (`handleBroadcastPatch`) |
| REST helpers (client) | `src/js/modules/broadcast-api.js` |
| Story row styles | `src/css/main.css` (`.scene-story-bundle-row__name`, `__name-edit`) |

---

## Testing checklist (manual)

1. New story → `Scene1` appears, no extra modals.
2. Active story, zero scenes → Save as… creates scene; map state saved.
3. Story with scenes → Add scene shows Yes/No copy modal; first scene in empty story does not.
4. Load scene, delete it from Story Manager while active → map unchanged, Save disabled, Save as… works, draft clears after save or after picking another scene/story.
5. Story rename: double-click title, duplicate name rejected (409 / alert).

---

## Copy-paste block (minimal prompt for an agent)

```
TOUCH map app: stories contain scenes. File mode uses /api/story-bundles; DB mode uses /api/broadcasts via touchBroadcastApi.

Active story: __touchActiveStoryId / __touchActiveBroadcastId. Scene edit context: __touchStorySceneEdit { storyId, sceneId, ... }.

If user deletes the ACTIVE scene from Story Manager, we KEEP the map and set __touchDeletedSceneDraft { storyId, previousSceneId, previousSceneName }; storyManager.detachActiveScenePreserveMap() clears active scene id without clearStory(). Save is disabled; only Save as… creates a new scene. Clear draft on story/scene change or successful Save as.

New story auto-creates first scene "Scene1" from current map when possible.

Add-scene "copy vs empty" modal only when story already has ≥1 scene.

Story rename: PATCH story-bundles/:id or PATCH broadcasts/:id; UI double-click on story title in Story Manager.

See docs/story-scene-workflow-handoff.md in source repo for full detail.
```

---

*Generated as a workflow handoff; keep in sync when behavior changes.*
