import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChevronDown, Save, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/authContext';
import { getSupabase } from '@/lib/supabase';
import { formatWIB } from '@/lib/utils';
import { fetchRecConfig, fetchSiteQuota, overrideQuota, saveRecSettings } from '@/lib/recording/api';
import { daysLeft, floodDayMB, quotaPaused, remainingQuotaMb } from '@/lib/recording/estimate';
import type { RecConfig, SiteQuota } from '@/lib/recording/types';

type FloodStatus = 'waspada' | 'siaga' | 'bahaya';
type Pattern = { clipMin: number; everyMin: number; continuous: boolean };
type Form = {
  enabled: boolean;
  humanOn: boolean;
  humanPostSec: number;
  patterns: Record<FloodStatus, Pattern>;
  capGb: number;
  reserveMb: number;
  kbps: number;
};

// Kelas warna harus tertulis utuh agar terbaca Tailwind.
const STATUS: Record<FloodStatus, { label: string; text: string; dot: string }> = {
  waspada: { label: 'Waspada', text: 'text-status-waspada', dot: 'bg-status-waspada' },
  siaga: { label: 'Siaga', text: 'text-status-siaga', dot: 'bg-status-siaga' },
  bahaya: { label: 'Bahaya', text: 'text-status-bahaya', dot: 'bg-status-bahaya' },
};
const STATUSES: FloodStatus[] = ['waspada', 'siaga', 'bahaya'];
const ROW = 'sm:grid-cols-[5.5rem_1fr_3rem_4.5rem] sm:gap-3'; // kolom tabel status air (desktop)
// ponytail: pemakaian lokasi tanpa rekaman (sensor, snapshot, live), terukur ±0,75 GB/hari; knob kalibrasi, ubah bila pola berubah.
const BASE_DAY_GB = 0.75;
const POST_OPTIONS = [
  { sec: 30, label: '30 detik' },
  { sec: 60, label: '1 menit' },
  { sec: 120, label: '2 menit' },
  { sec: 300, label: '5 menit' },
];
const RESERVE_MB = [500, 1000, 2000];

const fmt = (n: number, d = 1) => n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const gb = (mb: number) => `${fmt(mb / 1000)} GB`;
const n0 = (v: number) => (Number.isNaN(v) ? 0 : v);

function toForm(c: RecConfig): Form {
  const pat = (clipMin: number, everyMin: number): Pattern => ({
    clipMin,
    everyMin: everyMin === 0 ? 5 : everyMin, // 0 = rekam terus; angka cadangan bila saklar dimatikan
    continuous: everyMin === 0,
  });
  return {
    enabled: c.recEnabled,
    humanOn: c.recHumanEnabled,
    humanPostSec: c.recHumanPostSec,
    patterns: {
      waspada: pat(c.recWaspadaClipMin, c.recWaspadaEveryMin),
      siaga: pat(c.recSiagaClipMin, c.recSiagaEveryMin),
      bahaya: pat(c.recBahayaClipMin, c.recBahayaEveryMin),
    },
    capGb: c.recFloodDailyCapMb / 1000,
    reserveMb: c.recQuotaReserveMb,
    kbps: c.cctvBitrateKbps,
  };
}

function toConfig(f: Form): RecConfig {
  const every = (p: Pattern) => (p.continuous ? 0 : n0(p.everyMin));
  const { waspada, siaga, bahaya } = f.patterns;
  return {
    recEnabled: f.enabled,
    recHumanEnabled: f.humanOn,
    recHumanPostSec: f.humanPostSec,
    recWaspadaClipMin: n0(waspada.clipMin),
    recWaspadaEveryMin: n0(waspada.everyMin), // Waspada tidak boleh rekam terus
    recSiagaClipMin: n0(siaga.clipMin),
    recSiagaEveryMin: every(siaga),
    recBahayaClipMin: n0(bahaya.clipMin),
    recBahayaEveryMin: every(bahaya),
    recFloodDailyCapMb: Math.round(n0(f.capGb) * 1000),
    recQuotaReserveMb: f.reserveMb,
    cctvBitrateKbps: n0(f.kbps),
  };
}

/** Pesan galat bila isian tidak sah; null bila boleh disimpan. Tidak ada angka kosong yang diubah diam-diam jadi 0. */
function validate(f: Form): string | null {
  const num = (v: number) => !Number.isNaN(v);
  if (!num(f.capGb) || !num(f.kbps)) return 'Isi semua angka dulu.';
  for (const s of STATUSES) {
    const { clipMin, everyMin, continuous } = f.patterns[s];
    if (!num(clipMin) || (!continuous && !num(everyMin))) return 'Isi semua angka dulu.';
  }
  for (const s of STATUSES) {
    const { clipMin, everyMin, continuous } = f.patterns[s];
    if (!Number.isInteger(clipMin) || (!continuous && !Number.isInteger(everyMin))) return 'Isi menit dengan angka bulat.';
  }
  if (!Number.isInteger(f.kbps)) return 'Bitrate harus angka bulat.';
  for (const s of STATUSES) {
    const { clipMin, everyMin, continuous } = f.patterns[s];
    if (clipMin < 0 || clipMin > 60) return `Lama rekam ${STATUS[s].label} 0–60 menit.`;
    if (continuous) continue;
    if (everyMin < 1 || everyMin > 240) return `Setiap ${STATUS[s].label} minimal 1 menit, maksimal 240.`;
    if (clipMin > everyMin) return 'Lama rekam tidak boleh lebih dari jaraknya.';
  }
  if (f.capGb < 0 || f.capGb > 20) return 'Batas banjir 0–20 GB per hari.';
  if (f.kbps < 64 || f.kbps > 8192) return 'Bitrate 64–8192 kbps.';
  return null;
}

function Num({ value, onChange, min, max, step, label, className = 'w-16' }: {
  value: number; onChange: (n: number) => void; min: number; max: number; step?: number; label: string; className?: string;
}) {
  return (
    <Input
      type="number" inputMode="decimal" min={min} max={max} step={step} aria-label={label}
      value={Number.isNaN(value) ? '' : value}
      onChange={(e) => onChange(e.target.valueAsNumber)}
      className={`h-10 text-center text-base tabular-nums ${className}`}
    />
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-border py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

export function CctvRecordingCard({ deviceId, deploymentSlug }: { deviceId: string; deploymentSlug: string }) {
  const { accessToken } = useAuth();
  const [saved, setSaved] = useState<RecConfig | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [quota, setQuota] = useState<SiteQuota | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resuming, setResuming] = useState(false);

  const reqId = useRef(0); // hanya respons terbaru yang boleh mengisi form
  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoadError(null);
    setSaved(null);
    try {
      const supabase = getSupabase();
      if (!supabase) throw new Error('Supabase belum dikonfigurasi');
      const [c, q] = await Promise.all([
        fetchRecConfig(supabase, deploymentSlug, deviceId),
        fetchSiteQuota(supabase, deploymentSlug),
      ]);
      if (id !== reqId.current) return;
      if (!c) throw new Error('Pengaturan perangkat tidak ditemukan');
      setSaved(c);
      setForm(toForm(c));
      setQuota(q);
    } catch (e) {
      if (id !== reqId.current) return;
      setLoadError(e instanceof Error ? e.message : 'Gagal memuat');
    }
  }, [deploymentSlug, deviceId]);

  useEffect(() => {
    void load();
    const ref = reqId;
    return () => {
      ref.current++; // batalkan muatan yang masih jalan
    };
  }, [load]);

  if (loadError) {
    return (
      <Card className="border-border bg-card p-4">
        <h3 className="font-semibold text-foreground">Rekaman CCTV</h3>
        <p className="mt-2 text-sm text-status-bahaya">Pengaturan rekaman gagal dimuat. {loadError}</p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => void load()}>Coba lagi</Button>
      </Card>
    );
  }
  if (!saved || !form) {
    return (
      <Card className="border-border bg-card p-4">
        <h3 className="font-semibold text-foreground">Rekaman CCTV</h3>
        <p className="mt-2 text-sm text-muted-foreground">Memuat pengaturan rekaman…</p>
      </Card>
    );
  }

  const patch = (p: Partial<Form>) => setForm({ ...form, ...p });
  const setPattern = (s: FloodStatus, p: Partial<Pattern>) =>
    patch({ patterns: { ...form.patterns, [s]: { ...form.patterns[s], ...p } } });

  // Untuk estimasi: every 0 = rekam terus; Waspada selalu berkala (min 1).
  const pattern = (s: FloodStatus) => {
    const p = form.patterns[s];
    const every = p.continuous ? 0 : n0(p.everyMin);
    return { clipMin: n0(p.clipMin), everyMin: s === 'waspada' ? Math.max(1, every) : every };
  };
  const dayMb = (s: FloodStatus) => floodDayMB(pattern(s), pattern('waspada'), n0(form.capGb) * 1000, n0(form.kbps));

  const remainingMb = quota ? remainingQuotaMb(quota) : null;
  const pause = saved.recEnabled ? quotaPaused(quota, saved.recQuotaReserveMb, new Date()) : null;
  const usableGb = remainingMb == null ? 0 : (remainingMb - form.reserveMb) / 1000;
  const daysAt = (s: FloodStatus) => daysLeft(usableGb, dayMb(s), BASE_DAY_GB);
  const remainTone =
    pause === 'low'
      ? 'text-status-bahaya'
      : remainingMb != null && remainingMb < saved.recQuotaReserveMb * 3
        ? 'text-status-waspada'
        : 'text-foreground';

  const reserveOptions = RESERVE_MB.includes(form.reserveMb)
    ? RESERVE_MB
    : [...RESERVE_MB, form.reserveMb].sort((a, b) => a - b);
  const postOptions = POST_OPTIONS.some((o) => o.sec === form.humanPostSec)
    ? POST_OPTIONS
    : [...POST_OPTIONS, { sec: form.humanPostSec, label: `${form.humanPostSec} detik` }].sort((a, b) => a.sec - b.sec);

  const handleSave = async () => {
    if (!accessToken) return toast.error('Sesi login tidak ditemukan');
    const invalid = validate(form);
    if (invalid) return toast.error(invalid);
    setSaving(true);
    try {
      const cfg = toConfig(form);
      await saveRecSettings(accessToken, deviceId, deploymentSlug, cfg);
      setSaved(cfg);
      toast.success('Pengaturan rekaman disimpan');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan');
    } finally {
      setSaving(false);
    }
  };

  const handleResume = async () => {
    if (!accessToken) return toast.error('Sesi login tidak ditemukan');
    setResuming(true);
    try {
      await overrideQuota(accessToken, deploymentSlug);
      const supabase = getSupabase();
      if (supabase) setQuota(await fetchSiteQuota(supabase, deploymentSlug));
      toast.success('Rekaman dilanjutkan');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal melanjutkan rekaman');
    } finally {
      setResuming(false);
    }
  };

  return (
    <Card className="border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-foreground">Rekaman CCTV</h3>
          <p className="text-sm text-muted-foreground">Disimpan 30 hari</p>
        </div>
        <Switch checked={form.enabled} onCheckedChange={(enabled) => patch({ enabled })} aria-label="Rekaman aktif" />
      </div>

      <div className="mt-4 rounded-lg bg-muted/50 p-3">
        <p className="text-sm text-muted-foreground">Sisa kuota internet lokasi (kartu Tri)</p>
        {remainingMb == null ? (
          <p className="mt-0.5 text-base font-semibold text-foreground">Belum ada info sisa kuota dari Tri</p>
        ) : (
          <p className={`mt-0.5 text-2xl font-bold tabular-nums ${remainTone}`}>±{gb(remainingMb)}</p>
        )}
        {quota?.smsAt && quota.bytesSinceSms != null && (
          <p className="mt-1 text-sm text-muted-foreground">Terpakai sejak SMS Tri: {fmt(quota.bytesSinceSms / 1e9)} GB</p>
        )}
        {quota?.packageExpiresAt && (
          <p className="mt-1 text-sm text-muted-foreground">Paket aktif sampai {formatWIB(quota.packageExpiresAt)}</p>
        )}
        {quota?.smsAt && quota.smsText && (
          <details className="group mt-2">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              Dari SMS Tri {formatWIB(quota.smsAt)}
            </summary>
            <p className="mt-2 rounded-md border border-border bg-background p-2 text-sm text-foreground">{quota.smsText}</p>
            <p className="mt-1 text-sm text-muted-foreground">Dikurangi pemakaian yang tercatat router sejak SMS itu.</p>
          </details>
        )}
      </div>

      {pause === 'low' && (
        <div className="mt-3 flex gap-2 rounded-lg border border-status-bahaya/30 bg-status-bahaya/10 p-3 text-sm" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-bahaya" />
          <div>
            <p className="font-semibold text-status-bahaya">Rekaman berhenti: kuota hampir habis</p>
            <p className="mt-0.5 text-foreground">Sensor air dan live tetap jalan. Setelah kuota diisi ulang, rekaman jalan lagi sendiri.</p>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="mt-2" disabled={resuming}>
                  {resuming ? 'Memproses...' : 'Lanjutkan rekaman'}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Lanjutkan rekaman?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Rekaman akan jalan terus sampai ada SMS kuota baru dari Tri. Kalau kuota habis, sensor air ikut putus.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Batal</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void handleResume()}>Lanjutkan</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      )}
      {pause === 'stale' && (
        <div className="mt-3 flex gap-2 rounded-lg border border-status-waspada/30 bg-status-waspada/10 p-3 text-sm" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-waspada" />
          <p className="font-semibold text-status-waspada">Info kuota tidak terbaca dari router</p>
        </div>
      )}

      <div className={form.enabled ? '' : 'pointer-events-none opacity-50'} aria-disabled={!form.enabled}>
        <Section
          title="Saat ada orang"
          action={<Switch checked={form.humanOn} onCheckedChange={(humanOn) => patch({ humanOn })} aria-label="Rekam saat ada orang" />}
        >
          <p className="text-sm text-muted-foreground">Kamera mulai merekam begitu melihat orang.</p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-foreground">
            Setelah orang pergi, tetap rekam selama
            <Select value={String(form.humanPostSec)} onValueChange={(v) => patch({ humanPostSec: Number(v) })} disabled={!form.humanOn}>
              <SelectTrigger className="h-10 w-32 text-base" aria-label="Lama rekam setelah orang pergi">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {postOptions.map((o) => (
                  <SelectItem key={o.sec} value={String(o.sec)}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </Section>

        <Section title="Saat air naik">
          <div className="space-y-4 text-sm sm:space-y-3">
            <div className={`hidden text-muted-foreground sm:grid ${ROW}`}>
              <span>Status</span><span>Pola rekam</span><span>Terus</span><span className="text-right">Per hari</span>
            </div>
            {STATUSES.map((s) => {
              const p = form.patterns[s];
              return (
                <div key={s} className={`grid grid-cols-[1fr_auto] items-center gap-2 ${ROW}`}>
                  <span className={`order-1 inline-flex items-center gap-1.5 font-semibold sm:order-none ${STATUS[s].text}`}>
                    <span className={`h-2.5 w-2.5 rounded-full ${STATUS[s].dot}`} />
                    {STATUS[s].label}
                  </span>
                  {p.continuous ? (
                    <span className="hidden h-10 items-center text-foreground sm:flex">Rekam terus-menerus</span>
                  ) : (
                    <span className="order-3 col-span-2 flex flex-wrap items-center gap-2 text-foreground sm:order-none sm:col-span-1">
                      Rekam
                      <Num value={p.clipMin} onChange={(v) => setPattern(s, { clipMin: v })} min={0} max={60} label={`Lama rekam ${STATUS[s].label} (menit)`} className="w-14" />
                      menit, setiap
                      <Num value={p.everyMin} onChange={(v) => setPattern(s, { everyMin: v })} min={1} max={240} label={`Jarak rekam ${STATUS[s].label} (menit)`} className="w-16" />
                      menit
                    </span>
                  )}
                  <span className="order-4 col-span-2 sm:order-none sm:col-span-1">
                    {s !== 'waspada' && (
                      <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                        <Switch checked={p.continuous} onCheckedChange={(continuous) =>
                          setPattern(s, continuous && !(p.clipMin > 0) ? { continuous, clipMin: 2 } : { continuous })
                        } aria-label={`${STATUS[s].label}: rekam terus`} />
                        <span className="sm:hidden">Rekam terus</span>
                      </label>
                    )}
                  </span>
                  <span className="order-2 whitespace-nowrap text-right tabular-nums text-muted-foreground sm:order-none">
                    ±{gb(dayMb(s))}<span className="sm:hidden">/hari</span>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-foreground">
            Batas rekaman banjir
            <Num value={form.capGb} onChange={(capGb) => patch({ capGb })} min={0} max={20} step={0.5} label="Batas harian (GB)" />
            GB per hari
          </div>
        </Section>

        <Section title="Saat kuota hampir habis">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-foreground">
            Hentikan semua rekaman bila sisa kuota di bawah
            <Select value={String(form.reserveMb)} onValueChange={(v) => patch({ reserveMb: Number(v) })}>
              <SelectTrigger className="h-10 w-32 text-base" aria-label="Batas sisa kuota">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {reserveOptions.map((mb) => (
                  <SelectItem key={mb} value={String(mb)}>{fmt(mb / 1000, mb % 1000 ? 1 : 0)} GB</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {remainingMb != null && !pause && usableGb > 0 && Number.isFinite(daysAt('bahaya')) && (
            <p className="mt-3 text-sm text-foreground">
              Sisa kuota cukup untuk ±<b>{fmt(daysAt('bahaya'), 0)} hari</b> banjir Bahaya, atau ±<b>{fmt(daysAt('siaga'), 0)} hari</b> Siaga.
            </p>
          )}
          <details className="group mt-3">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              Lanjutan
            </summary>
            <label className="mt-3 flex items-center justify-between gap-2 text-sm text-foreground">
              Bitrate kamera (kbps), untuk perkiraan
              <Num value={form.kbps} onChange={(kbps) => patch({ kbps })} min={64} max={8192} label="Bitrate kamera (kbps)" className="w-20" />
            </label>
          </details>
        </Section>
      </div>

      <Button type="button" className="mt-2 gap-2" disabled={saving} onClick={() => void handleSave()}>
        <Save className="h-4 w-4" />
        {saving ? 'Menyimpan...' : 'Simpan'}
      </Button>
    </Card>
  );
}
