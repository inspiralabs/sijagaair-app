import type { SijagakaliClient } from '../supabase';
import type { RecConfig, Recording, SiteQuota } from './types';

const API_BASE = import.meta.env.VITE_SIJAGAKALIAPI_URL ?? '';

const REC_COLUMNS =
  'rec_enabled, rec_human_enabled, rec_human_post_sec, rec_waspada_clip_min, rec_waspada_every_min, ' +
  'rec_siaga_clip_min, rec_siaga_every_min, rec_bahaya_clip_min, rec_bahaya_every_min, ' +
  'rec_flood_daily_cap_mb, rec_quota_reserve_mb, cctv_bitrate_kbps';

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v);
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

export async function fetchRecConfig(
  supabase: SijagakaliClient,
  slug: string,
  deviceId: string,
): Promise<RecConfig | null> {
  const { data, error } = await supabase
    .from('device_configs')
    .select(REC_COLUMNS)
    .eq('deployment_slug', slug)
    .eq('device_id', deviceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as unknown as Row;
  return {
    recEnabled: Boolean(r.rec_enabled),
    recHumanEnabled: Boolean(r.rec_human_enabled),
    recHumanPostSec: num(r.rec_human_post_sec),
    recWaspadaClipMin: num(r.rec_waspada_clip_min),
    recWaspadaEveryMin: num(r.rec_waspada_every_min),
    recSiagaClipMin: num(r.rec_siaga_clip_min),
    recSiagaEveryMin: num(r.rec_siaga_every_min),
    recBahayaClipMin: num(r.rec_bahaya_clip_min),
    recBahayaEveryMin: num(r.rec_bahaya_every_min),
    recFloodDailyCapMb: num(r.rec_flood_daily_cap_mb),
    recQuotaReserveMb: num(r.rec_quota_reserve_mb),
    cctvBitrateKbps: num(r.cctv_bitrate_kbps),
  };
}

export async function fetchSiteQuota(supabase: SijagakaliClient, slug: string): Promise<SiteQuota | null> {
  const { data, error } = await supabase.from('site_quota').select('*').eq('deployment_slug', slug).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as unknown as Row;
  return {
    deploymentSlug: String(r.deployment_slug),
    routerTotalBytes: numOrNull(r.router_total_bytes),
    routerReadAt: (r.router_read_at as string | null) ?? null,
    monthKey: (r.month_key as string | null) ?? null,
    monthBytes: num(r.month_bytes ?? 0),
    bytesSinceSms: num(r.bytes_since_sms ?? 0),
    smsText: (r.sms_text as string | null) ?? null,
    smsAt: (r.sms_at as string | null) ?? null,
    smsRemainingMb: numOrNull(r.sms_remaining_mb),
    smsCount: num(r.sms_count ?? 0),
    overrideAt: (r.override_at as string | null) ?? null,
    packageName: (r.package_name as string | null) ?? null,
    packageExpiresAt: (r.package_expires_at as string | null) ?? null,
    updatedAt: (r.updated_at as string | null) ?? null,
  };
}

/** dayIso 'YYYY-MM-DD' dalam WIB (UTC+7); rentang [00:00, 00:00 hari berikutnya). */
export async function fetchRecordings(
  supabase: SijagakaliClient,
  slug: string,
  deviceId: string,
  dayIso: string,
): Promise<Recording[]> {
  const start = new Date(`${dayIso}T00:00:00+07:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const { data, error } = await supabase
    .from('cctv_recordings')
    .select('id, trigger, started_at, ended_at, bytes, status, error, detect_status, person_count, detect_image_path')
    .eq('deployment_slug', slug)
    .eq('device_id', deviceId)
    .gte('started_at', start.toISOString())
    .lt('started_at', end.toISOString())
    .order('started_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Row[]).map((r) => ({
    id: String(r.id),
    trigger: r.trigger as Recording['trigger'],
    startedAt: String(r.started_at),
    endedAt: (r.ended_at as string | null) ?? null,
    bytes: numOrNull(r.bytes),
    status: r.status as Recording['status'],
    error: (r.error as string | null) ?? null,
    detectStatus: (r.detect_status as Recording['detectStatus']) ?? null,
    personCount: numOrNull(r.person_count),
    detectImagePath: (r.detect_image_path as string | null) ?? null,
  }));
}

async function call<T>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Permintaan gagal (${res.status})`);
  return body;
}

export async function saveRecSettings(token: string, deviceId: string, slug: string, cfg: RecConfig): Promise<void> {
  await call(token, `/api/device/${encodeURIComponent(deviceId)}/settings`, {
    method: 'POST',
    body: {
      deployment_slug: slug,
      rec_enabled: cfg.recEnabled,
      rec_human_enabled: cfg.recHumanEnabled,
      rec_human_post_sec: cfg.recHumanPostSec,
      rec_waspada_clip_min: cfg.recWaspadaClipMin,
      rec_waspada_every_min: cfg.recWaspadaEveryMin,
      rec_siaga_clip_min: cfg.recSiagaClipMin,
      rec_siaga_every_min: cfg.recSiagaEveryMin,
      rec_bahaya_clip_min: cfg.recBahayaClipMin,
      rec_bahaya_every_min: cfg.recBahayaEveryMin,
      rec_flood_daily_cap_mb: cfg.recFloodDailyCapMb,
      rec_quota_reserve_mb: cfg.recQuotaReserveMb,
      cctv_bitrate_kbps: cfg.cctvBitrateKbps,
    },
  });
}

export const getClipUrl = (token: string, id: string, download: boolean) =>
  call<{ url: string; expiresIn: number }>(
    token,
    `/api/cctv/recordings/${encodeURIComponent(id)}/url${download ? '?download=1' : ''}`,
  );

export const overrideQuota = (token: string, slug: string) =>
  call<{ ok: boolean; override_at: string }>(token, '/api/site-quota/override', {
    method: 'POST',
    body: { deployment_slug: slug },
  });

export const recordVideo = (token: string, deviceId: string, slug: string, seconds: number) =>
  call<{ ok: boolean; until: string }>(token, `/api/cctv/${encodeURIComponent(deviceId)}/record`, {
    method: 'POST',
    body: { deployment_slug: slug, seconds },
  });
