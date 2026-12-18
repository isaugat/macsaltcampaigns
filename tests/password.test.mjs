import test from 'node:test';
import assert from 'node:assert/strict';
import { DUMMY_PASSWORD_HASH, hashPassword, validNewPassword, verifyPassword } from '../worker/password.mjs';

test('salted password hashes verify only the matching password', async () => {
  const password = 'A correct horse battery staple 2026';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.match(first, /^pbkdf2-sha256-x6\$100000\$/);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('wrong password', first), false);
  assert.equal(await verifyPassword(password, DUMMY_PASSWORD_HASH), false);
});

test('new passwords require length, but no character-composition rule', () => {
  assert.equal(validNewPassword('short'), false);
  assert.equal(validNewPassword('six ch'), true, 'the minimum is 6 characters');
  assert.equal(validNewPassword('a simple passphrase with spaces'), true);
  assert.equal(validNewPassword('x'.repeat(129)), false);
});
