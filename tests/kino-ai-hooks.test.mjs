import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiModuleUrl, loadAIModule, validateAIInstance, AI_HOOK_VERSION } from '../web/game/ai-hooks.mjs';

test('AI modules resolve to web/game/ai/<mode>-ai.mjs and a missing module means no AI', async () => {
  assert.match(aiModuleUrl('zombies'), /\/web\/game\/ai\/zombies-ai\.mjs$/);
  assert.throws(() => aiModuleUrl('../x'), /Invalid AI mode/);
  assert.equal(await loadAIModule('definitely-not-a-mode'), null);
  assert.equal(AI_HOOK_VERSION, 1);
});

test('AI instances must provide the hook functions; hitTest is optional', () => {
  const ai = { step() {}, render() {}, damageActor() {}, onPlayerDowned() {}, dispose() {} };
  assert.equal(validateAIInstance(ai), ai);
  assert.throws(() => validateAIInstance({ ...ai, step: undefined }), /step/);
  assert.throws(() => validateAIInstance({ ...ai, hitTest: 1 }), /hitTest/);
});
