import type { SiteQuota } from './types';

export type Pattern = { clipMin: number; everyMin: number };

const STALE_MS = 60 * 60 * 1000;

export const mbPerMin = (kbps: number) => (kbps * 60) / 8 / 1000;

/** everyMin = 0 berarti rekam terus. */
const minPerDay = (p: Pattern) =>
  p.clipMin <= 0 ? 0 : p.everyMin <= 0 ? 1440 : (Math.min(p.clipMin, p.everyMin) / p.everyMin) * 1440;

/** MB/hari bila status bertahan seharian; lewat batas harian, sisa hari ikut pola Waspada. */
export function floodDayMB(p: Pattern, waspada: Pattern, capMB: number, kbps: number) {
  const r = mbPerMin(kbps);
  const full = minPerDay(p) * r;
  if (capMB <= 0 || full <= capMB) return full;
  const minsToCap = capMB / (full / 1440);
  return capMB + (1440 - minsToCap) * (minPerDay(waspada) / 1440) * r;
}

/** Sisa kuota (MB): SMS terakhir dikurangi pemakaian router sejak SMS itu; null bila belum ada SMS. */
export function remainingQuotaMb(q: Pick<SiteQuota, 'smsRemainingMb' | 'bytesSinceSms'>): number | null {
  if (q.smsRemainingMb == null) return null;
  return Math.max(0, q.smsRemainingMb - q.bytesSinceSms / 1e6);
}

/** Selaras quotaGate di backend. */
export function quotaPaused(q: SiteQuota | null, reserveMb: number, now: Date): null | 'stale' | 'low' {
  if (!q || !q.routerReadAt || now.getTime() - new Date(q.routerReadAt).getTime() > STALE_MS) return 'stale';
  if (q.overrideAt && (!q.smsAt || new Date(q.overrideAt) > new Date(q.smsAt))) return null;
  const remaining = remainingQuotaMb(q);
  return remaining != null && remaining < reserveMb ? 'low' : null;
}

/** Hari tersisa; Infinity bila tak ada pemakaian. */
export function daysLeft(usableGb: number, dayMb: number, baseDayGb: number) {
  const perDay = dayMb / 1000 + baseDayGb;
  return perDay <= 0 ? Infinity : Math.max(0, usableGb) / perDay;
}
