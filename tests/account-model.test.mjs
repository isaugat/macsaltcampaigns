import test from 'node:test';
import assert from 'node:assert/strict';
import { permissionsFor, validateInquiry, validatePayoutMethod, validateProfile, validateSocialProfile } from '../site/assets/account-model.mjs';

test('public profile links are normalised and reject posts and unsafe hosts', () => {
  assert.deepEqual(validateSocialProfile('instagram', 'https://www.instagram.com/Sample_Creator/?utm_source=test'), { url: 'https://www.instagram.com/sample_creator', label: '@sample_creator' });
  assert.equal(validateSocialProfile('youtube', 'https://youtube.com/channel/UCaBc').url, 'https://www.youtube.com/channel/UCaBc');
  assert.throws(() => validateSocialProfile('instagram', 'https://www.instagram.com/reel/video/'), /profile link/);
  assert.throws(() => validateSocialProfile('tiktok', 'https://tiktok.com.evil.example/@profile'), /profile link/);
  assert.throws(() => validateSocialProfile('tiktok', 'https://user:secret@tiktok.com/@profile'), /public HTTPS/);
});

test('payout methods keep only the last digits in the label', () => {
  assert.equal(validatePayoutMethod({ method: 'khalti', name: 'Riya', number: '98-1234 5678' }).label, 'Khalti ••5678');
  assert.equal(validatePayoutMethod({ method: 'bank', name: 'Riya', bank: 'Nabil', branch: '', number: '0012 3456' }).label, 'Nabil ••3456');
  assert.throws(() => validatePayoutMethod({ method: 'esewa', name: 'Riya', number: '12345' }), /10-digit/);
  assert.throws(() => validatePayoutMethod({ method: 'paypal' }), /payout method/);
});

test('profiles, enquiries and roles reject bad values', () => {
  assert.throws(() => validateProfile({ name: ' ', avatar: 'rose' }, false), /Name/);
  assert.throws(() => validateInquiry({ name: 'Asha', company: 'Peak', phone: '9800000000', budget: 'lots', time: 'morning' }), /budget/);
  assert.deepEqual(permissionsFor('finance'), { campaigns: false, review: false, support: false, inquiries: false, payouts: true, team: false });
});
