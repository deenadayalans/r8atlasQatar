#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * End-to-end FILE workflow test for story-bundles + scenes.
 *
 * Usage:
 *   npm run test:workflow:file
 *
 * Optional env:
 *   TOUCH_BASE_URL=http://localhost:5502
 */

const fs = require('fs');
const path = require('path');

const BASE_URL = String(process.env.TOUCH_BASE_URL || 'http://localhost:5502').replace(/\/+$/, '');
const ROOT = path.join(__dirname, '..');
const STORIES_DIR = path.join(ROOT, 'assets', 'stories');
const SCENES_DIR = path.join(ROOT, 'assets', 'scenes');

function logStep(name) {
  console.log(`\n[STEP] ${name}`);
}

function pass(msg) {
  console.log(`  PASS: ${msg}`);
}

function fail(msg) {
  throw new Error(msg);
}

async function api(pathname, init = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers || {});
  const res = await fetch(`${BASE_URL}${pathname}`, Object.assign({}, init, { headers }));
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

function expectStatus(resp, expectedStatuses, context) {
  if (!expectedStatuses.includes(resp.status)) {
    fail(`${context} failed: expected ${expectedStatuses.join('/')} got ${resp.status} body=${JSON.stringify(resp.data)}`);
  }
}

async function run() {
  const testId = `qa_file_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const storyName = `QA File Story ${Date.now()}`;
  const storyFile = path.join(STORIES_DIR, `${testId}.json`);
  const sceneDir = path.join(SCENES_DIR, testId);

  console.log(`[INFO] Base URL: ${BASE_URL}`);
  console.log(`[INFO] Test story id: ${testId}`);

  logStep('Create story bundle');
  const createStory = await api('/api/story-bundles/save', {
    method: 'POST',
    body: JSON.stringify({
      touchStoryBundleVersion: 1,
      id: testId,
      name: storyName,
      sceneIds: [],
      homeSceneId: null,
      visibleSlotCount: 6,
      slots: Array.from({ length: 12 }, () => null),
      payload: {}
    })
  });
  expectStatus(createStory, [200], 'Create story bundle');
  pass('Story bundle created');

  if (!fs.existsSync(storyFile)) fail(`Story file missing on disk: ${storyFile}`);
  pass('Story file exists on disk');

  logStep('Verify story list includes test story');
  const list1 = await api('/api/story-bundles', { method: 'GET' });
  expectStatus(list1, [200], 'List story bundles');
  const listed = Array.isArray(list1.data) && list1.data.some((r) => String(r.id) === testId);
  if (!listed) fail('Created story missing from /api/story-bundles list');
  pass('Story is listed');

  logStep('Create scene + duplicate create guard');
  const createSceneA = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Scene A', payload: { foo: 'bar' } })
  });
  expectStatus(createSceneA, [200], 'Create scene A');
  const sceneA = createSceneA.data && createSceneA.data.scene;
  if (!sceneA || !sceneA.id) fail('Scene A create did not return scene id');
  pass('Scene A created');

  const createSceneB = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Scene B', payload: { hello: 'world' } })
  });
  expectStatus(createSceneB, [200], 'Create scene B');
  const sceneB = createSceneB.data && createSceneB.data.scene;
  if (!sceneB || !sceneB.id) fail('Scene B create did not return scene id');
  pass('Scene B created');

  const createDup = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Scene A', payload: {} })
  });
  expectStatus(createDup, [409], 'Duplicate scene create');
  pass('Duplicate scene create blocked');

  if (!fs.existsSync(sceneDir)) fail(`Scene directory missing on disk: ${sceneDir}`);
  pass('Scene directory exists on disk');

  logStep('Rename scene + duplicate rename guard');
  const renameA = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes/${encodeURIComponent(sceneA.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Scene A1' })
  });
  expectStatus(renameA, [200], 'Rename scene A');
  pass('Scene rename works');

  const renameDup = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes/${encodeURIComponent(sceneA.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Scene B' })
  });
  expectStatus(renameDup, [409], 'Duplicate rename');
  pass('Duplicate rename blocked');

  logStep('Story save strips legacy homeSceneId');
  const getStory = await api(`/api/story-bundles/${encodeURIComponent(testId)}`, { method: 'GET' });
  expectStatus(getStory, [200], 'Get story before save');
  const bundle = Object.assign({}, getStory.data || {});
  bundle.homeSceneId = String(sceneB.id);
  const saveWithLegacyHome = await api('/api/story-bundles/save', {
    method: 'POST',
    body: JSON.stringify(bundle)
  });
  expectStatus(saveWithLegacyHome, [200], 'Save story with legacy homeSceneId in body');

  const getStory2 = await api(`/api/story-bundles/${encodeURIComponent(testId)}`, { method: 'GET' });
  expectStatus(getStory2, [200], 'Get story after save');
  const persistedHome = getStory2.data && getStory2.data.homeSceneId;
  if (persistedHome != null && String(persistedHome).trim() !== '') {
    fail('Expected homeSceneId to be stripped on save (no dedicated home scene)');
  }
  pass('homeSceneId is not persisted on bundle JSON');

  const scenes = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes`, { method: 'GET' });
  expectStatus(scenes, [200], 'List scenes');
  const anyHome = Array.isArray(scenes.data) && scenes.data.some((s) => s && s.is_home);
  if (anyHome) fail('Expected is_home false for all scenes in file API');
  pass('Scene list never marks a dedicated home');

  logStep('Delete scenes');
  const delA = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes/${encodeURIComponent(sceneA.id)}`, {
    method: 'DELETE'
  });
  expectStatus(delA, [200], 'Delete scene A');
  pass('Scene A delete works');

  const delB = await api(`/api/story-bundles/${encodeURIComponent(testId)}/scenes/${encodeURIComponent(sceneB.id)}`, {
    method: 'DELETE'
  });
  expectStatus(delB, [200], 'Delete scene B');
  pass('Scene B delete works');

  logStep('Delete story + disk cleanup');
  const delStory = await api(`/api/story-bundles/${encodeURIComponent(testId)}`, { method: 'DELETE' });
  expectStatus(delStory, [200], 'Delete story bundle');
  pass('Story delete API succeeded');

  if (fs.existsSync(storyFile)) fail('Story file still exists after delete');
  if (fs.existsSync(sceneDir)) fail('Scene directory still exists after delete');
  pass('Story file and scene directory removed from disk');

  console.log('\n✅ FILE workflow test completed successfully.');
}

run().catch((err) => {
  console.error('\n❌ FILE workflow test failed.');
  console.error(err && err.stack ? err.stack : String(err));
  process.exitCode = 1;
});

