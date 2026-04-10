# Workflow Test Guide

This project now includes two end-to-end workflow test scripts:

- DB mode: `npm run test:workflow:db`
- File mode: `npm run test:workflow:file`

These tests validate create/update/delete flows for stories and scenes, plus Home/slot behavior.

## 1) Prerequisites

- Node.js 20+
- App server running on `http://localhost:5502`
- For DB test:
  - Postgres running and reachable by `DATABASE_URL`
  - DB schema initialized (normal app startup does this)

## 2) Start the app

DB mode:

```bash
npm run start:db
```

File mode:

```bash
npm run start:file
```

## 3) Run tests

DB workflow:

```bash
npm run test:workflow:db
```

File workflow:

```bash
npm run test:workflow:file
```

## 4) Optional environment overrides

Use a different host:

```bash
TOUCH_BASE_URL=http://your-host:5502 npm run test:workflow:db
```

DB test custom user credentials:

```bash
TOUCH_TEST_EMAIL=qa@example.com TOUCH_TEST_PASSWORD=supersecret123 npm run test:workflow:db
```

## 5) How to read results

Each test prints:

- `[STEP] <name>` sections
- `PASS: <check>` lines for each assertion
- Final summary:
  - `✅ ... completed successfully.` or
  - `❌ ... failed.` with error details

## 6) Save report artifacts (for team sharing)

Save console output to log files:

```bash
npm run test:workflow:db | tee reports/workflow-db.log
npm run test:workflow:file | tee reports/workflow-file.log
```

If `reports/` does not exist:

```bash
mkdir -p reports
```

## 7) What each test covers

### DB workflow (`test:workflow:db`)

- Auth register/login/session
- Story (broadcast) create/list/delete
- Scene create/rename/delete
- Duplicate name guards (create + rename)
- Home assignment and `is_home` verification
- Quick slots save/get round-trip
- Active story set/get
- Home delete guard
- Post-delete active-story cleanup

### File workflow (`test:workflow:file`)

- Story bundle create/list/delete
- Scene create/rename/delete
- Duplicate name guards (create + rename)
- Home update via story save (`homeSceneId`)
- Home delete guard
- File-system cleanup check after story delete:
  - `assets/stories/<id>.json` removed
  - `assets/scenes/<id>/` removed

## 8) Troubleshooting

- `ECONNREFUSED`: server is not running on `TOUCH_BASE_URL`
- `401 Unauthorized` in DB test: auth/session issue; restart server and rerun
- `409` conflict where unexpected: likely duplicate test names from a previous interrupted run
- If tests fail after code changes, treat as release blocker for story/scene workflow
