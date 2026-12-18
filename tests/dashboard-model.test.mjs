import test from 'node:test';
import assert from 'node:assert/strict';
import { creditFor, nextCheck, nowSeconds, validatePost } from '../site/assets/dashboard-model.mjs';

const base = { previous: 0, rate: 100, cap: 10000, budget: 100000, earned: 0, spend: 0 };
const credit = (views, extra = {}) => creditFor({ ...base, observed: views, eligible: views, ...extra }).credit;

test('credits accumulate exactly, stop at the cap and budget, and can be corrected down', () => {
  assert.equal(credit(9), 0);
  assert.equal(credit(10, { previous: 9 }), 1);
  assert.equal(credit(1e10, { rate: 1e8, earned: 1, spend: 1 }), 9999);
  assert.equal(credit(1e6, { budget: 500, spend: 400 }), 100);
  assert.equal(credit(10000, { previous: 50000, earned: 5000, spend: 5000 }), -4000);
  assert.equal(credit(900000, { previous: 1e6, earned: 10000, spend: 10000 }), 0, 'still above the cap');
  assert.throws(() => credit(1.5), /whole view counts/);
  assert.throws(() => creditFor({ ...base, observed: 1, eligible: 2 }), /cannot exceed/);
});

test('the next check follows the last count and pauses with the campaign', () => {
  const now = nowSeconds(), clip = { id: 'a', campaignId: 'c', status: 'approved', approvedAt: now - 7200 };
  const state = { snapshots: [], campaigns: [{ id: 'c', status: 'published', startsAt: now - 9000, endsAt: now + 9000, interval: 6 }] };
  assert.equal(nextCheck(state, clip), now - 7200 + 21600);
  state.snapshots.push({ clipId: 'a', at: now });
  assert.equal(nextCheck(state, clip), now + 21600);
  state.campaigns[0].status = 'paused';
  assert.equal(nextCheck(state, clip), null);
});

test('posted links become one canonical URL per video', () => {
  assert.equal(validatePost('https://instagram.com/p/abc123?utm_source=test#x', 'instagram'), 'https://www.instagram.com/reel/abc123/');
  for (const link of ['https://www.youtube.com/watch?v=abc123&utm_source=test', 'https://youtu.be/abc123', 'https://youtube.com/shorts/abc123/']) assert.equal(validatePost(link, 'youtube'), 'https://www.youtube.com/watch?v=abc123');
  for (const link of ['https://www.facebook.com/watch/?v=12', 'https://m.facebook.com/reel/12', 'https://facebook.com/page/videos/12/']) assert.equal(validatePost(link, 'facebook'), 'https://www.facebook.com/watch/?v=12');
  assert.throws(() => validatePost('https://www.tiktok.com/@someone', 'tiktok'), /video link/);
  assert.throws(() => validatePost('https://www.facebook.com/someone', 'facebook'), /video link/);
  assert.throws(() => validatePost('https://tiktok.com.evil.example/@a/video/12', 'tiktok'), /video link/);
  assert.throws(() => validatePost('https://user:pass@instagram.com/reel/a/', 'instagram'), /public HTTPS/);
  assert.throws(() => validatePost('javascript:alert(1)', 'youtube'), /public HTTPS/);
});
