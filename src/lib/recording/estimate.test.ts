import { describe, expect, it } from 'vitest';
import { daysLeft, floodDayMB, quotaPaused, remainingQuotaMb } from './estimate';
import type { SiteQuota } from './types';

const waspada = { clipMin: 2, everyMin: 15 };
const now = new Date('2026-11-29T12:00:00Z');
const q = (o: Partial<SiteQuota> = {}): SiteQuota => ({
  deploymentSlug: 's', routerTotalBytes: 1, routerReadAt: '2026-11-29T11:50:00Z', monthKey: '2026-11',
  monthBytes: 0, bytesSinceSms: 0, smsText: null, smsAt: '2026-11-29T08:00:00Z', smsRemainingMb: 5000,
  smsCount: 1, overrideAt: null, updatedAt: null, ...o,
});

describe('floodDayMB', () => {
  it('periodic pattern below cap', () => {
    expect(floodDayMB(waspada, waspada, 3000, 512)).toBeCloseTo(737, -1);
    expect(Math.abs(floodDayMB(waspada, waspada, 3000, 512) - 737)).toBeLessThan(1);
  });
  it('continuous hits cap then falls back to waspada', () => {
    expect(Math.abs(floodDayMB({ clipMin: 2, everyMin: 0 }, waspada, 3000, 512) - 3337)).toBeLessThan(5);
  });
  it('clip 0 = off', () => expect(floodDayMB({ clipMin: 0, everyMin: 5 }, waspada, 3000, 512)).toBe(0));
});

describe('remainingQuotaMb', () => {
  it('subtracts router usage since sms', () => expect(remainingQuotaMb({ smsRemainingMb: 1000, bytesSinceSms: 200e6 })).toBe(800));
  it('clamps at 0', () => expect(remainingQuotaMb({ smsRemainingMb: 100, bytesSinceSms: 500e6 })).toBe(0));
  it('null without sms', () => expect(remainingQuotaMb({ smsRemainingMb: null, bytesSinceSms: 5 })).toBeNull());
});

describe('quotaPaused', () => {
  it('stale when row/read missing or old', () => {
    expect(quotaPaused(null, 1000, now)).toBe('stale');
    expect(quotaPaused(q({ routerReadAt: null }), 1000, now)).toBe('stale');
    expect(quotaPaused(q({ routerReadAt: '2026-11-29T10:00:00Z' }), 1000, now)).toBe('stale');
  });
  it('low below reserve, null otherwise', () => {
    expect(quotaPaused(q({ smsRemainingMb: 500 }), 1000, now)).toBe('low');
    expect(quotaPaused(q(), 1000, now)).toBeNull();
    expect(quotaPaused(q({ smsRemainingMb: null }), 1000, now)).toBeNull();
  });
  it('override newer than sms lifts pause', () => {
    expect(quotaPaused(q({ smsRemainingMb: 500, overrideAt: '2026-11-29T09:00:00Z' }), 1000, now)).toBeNull();
    expect(quotaPaused(q({ smsRemainingMb: 500, overrideAt: '2026-11-29T07:00:00Z' }), 1000, now)).toBe('low');
    expect(quotaPaused(q({ smsRemainingMb: 500, smsAt: null, overrideAt: '2026-11-29T07:00:00Z' }), 1000, now)).toBeNull();
  });
});

describe('daysLeft', () => {
  it('divides usable by daily use', () => expect(daysLeft(10, 1000, 1)).toBe(5));
  it('infinite with no use', () => expect(daysLeft(10, 0, 0)).toBe(Infinity));
});
