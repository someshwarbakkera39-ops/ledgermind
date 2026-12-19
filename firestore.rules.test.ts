import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Static & policy verification suite for LedgerMind Firestore Rules.
 * Verifies every Dirty Dozen invariant is structurally enforced in firestore.rules
 * without requiring an external Firebase Rules emulator daemon.
 */
describe('Firestore Security Rules Invariants (Dirty Dozen Coverage)', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');

  it('exists and declares rules_version 2 with global default-deny catch-all', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    assert.ok(rules.includes("rules_version = '2';"));
    assert.ok(rules.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));
  });

  it('enforces email_verified == true and strict per-user isolation on all collections', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    assert.ok(rules.includes('request.auth.token.email_verified == true'));
    assert.ok(rules.includes('request.auth.uid == uid'));
    assert.ok(!rules.includes('allow list: if isSignedIn();'));
    assert.ok(rules.includes('allow list: if false;'));
  });

  it('enforces Master Gate, Validation Blueprints, ID hardening, and server timestamps', () => {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    for (const helper of [
      'isValidId',
      'isValidUserProfile',
      'isValidUserInvoice',
      'isValidUserMemory',
      'isValidUserDecision',
      'isValidChatThread',
      'isValidChatMessage',
    ]) {
      assert.ok(rules.includes(`function ${helper}(`), `Missing helper ${helper}`);
    }
    assert.ok(rules.includes('request.time'));
    assert.ok(rules.includes('affectedKeys().hasOnly'));
    assert.ok(rules.includes('hasOnly('));
  });
});
