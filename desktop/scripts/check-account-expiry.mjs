/* Pure regression for the two Muse account clocks (no Electron/backend needed).
 * Run: node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-account-expiry.mjs
 * hatch_sess ≈ 30 days is the login session shown as the primary badge; hatch_vml ≈ 48h is an
 * auto-renewed workspace lease shown separately. Real cookie timestamps are never fabricated.
 */
import { expiryLabel, leaseLabel } from '../src/lib/format.ts';

const D = 86400;
const now = Math.floor(Date.now() / 1000);
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };

// User's two real accounts at 2026-12-25 09:39 (remaining sess 29.47d / 29.56d, vml 1.99d / 1.56d).
const a1 = expiryLabel({ sess_expires_at: now + Math.round(29.47 * D), expires_at: now + Math.round(1.99 * D), one_tap_ready: true });
const a2 = expiryLabel({ sess_expires_at: now + Math.round(29.56 * D), expires_at: now + Math.round(1.56 * D), one_tap_ready: true });
assert(a1.text === '剩 30 天' && a1.tone === 'ok', 'login session 29.47d should show 30 days: ' + JSON.stringify(a1));
assert(a2.text === '剩 30 天' && a2.tone === 'ok', 'login session 29.56d should show 30 days: ' + JSON.stringify(a2));
const l1 = leaseLabel({ vml_expires_at: now + Math.round(1.99 * D), expires_at: now + Math.round(1.99 * D) });
const l2 = leaseLabel({ vml_expires_at: now + Math.round(1.56 * D), expires_at: now + Math.round(1.56 * D) });
assert(l1.text === '剩 1.99 天' && l2.text === '剩 1.56 天', 'workspace lease must stay visible as ~48h: ' + JSON.stringify([l1, l2]));

// A freshly issued / One-Tap renewed session is 30 days; countdown then falls naturally.
assert(expiryLabel({ sess_expires_at: now + 30 * D, one_tap_ready: true }).text === '剩 30 天', 'fresh 30d session');
assert(expiryLabel({ sess_expires_at: now + Math.round(28.4 * D), one_tap_ready: true }).text === '剩 29 天', 'countdown 28.4d -> 29');
assert(expiryLabel({ sess_expires_at: now + Math.round(21 * D), one_tap_ready: true }).text === '剩 21 天', 'demo 21d');
assert(expiryLabel({ sess_expires_at: now + Math.round(9 * D), one_tap_ready: false }).text === '剩 9.0 天', 'below 10 days keeps one decimal');
assert(expiryLabel({ sess_expires_at: now - 60, one_tap_ready: false }).tone === 'bad', 'expired session is bad');
assert(expiryLabel({ sess_expires_at: now + Math.round(5 * D), one_tap_ready: false }).tone === 'warn', 'short session without One-Tap warns');
assert(expiryLabel({ sess_expires_at: now + Math.round(5 * D), one_tap_ready: true }).tone === 'ok', 'short session with One-Tap is renewable');
// Legacy records without hatch_sess expiry still fall back to effective expiry instead of disappearing.
assert(expiryLabel({ expires_at: now + Math.round(1.7 * D) }).text === '剩 1.7 天', 'legacy fallback');
assert(leaseLabel({ expires_at: now - 60 }).tone === 'warn' && leaseLabel({ expires_at: now - 60 }).text.includes('自动续租'), 'lapsed lease explains auto-renewal');
assert(leaseLabel({}).text === '未记录', 'missing lease');
console.log('PASS: primary badge shows 30-day login session (' + a1.text + '/' + a2.text + '), workspace lease stays separate (' + l1.text + '/' + l2.text + '), countdown/tones/fallbacks correct');
