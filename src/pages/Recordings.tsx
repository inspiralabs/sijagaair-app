import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/lib/authContext';
import { useLiveData } from '@/lib/liveDataContext';
import { getSupabase } from '@/lib/supabase';
import { getDefaultDeploymentSlug } from '@/lib/sijagakaliEnv';
import { fetchRecordings, getClipUrl } from '@/lib/recording/api';
import { getSignedUrl } from '@/lib/sijagakali/signedUrlCache';
import type { Recording } from '@/lib/recording/types';
import { formatTimeWIB } from '@/lib/utils';

// Kelas statis: Tailwind tidak bisa membaca nama kelas yang dirangkai.
const TRIGGER: Record<Recording['trigger'], { label: string; text: string; dot: string }> = {
  human: { label: 'Orang', text: 'text-primary', dot: 'bg-primary' },
  waspada: { label: 'Waspada', text: 'text-status-waspada', dot: 'bg-status-waspada' },
  siaga: { label: 'Siaga', text: 'text-status-siaga', dot: 'bg-status-siaga' },
  bahaya: { label: 'Bahaya', text: 'text-status-bahaya', dot: 'bg-status-bahaya' },
  manual: { label: 'Manual', text: 'text-foreground', dot: 'bg-muted-foreground' },
};

export function formatDuration(startedAt: string, endedAt: string): string {
  const total = Math.max(0, Math.round((+new Date(endedAt) - +new Date(startedAt)) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return [m > 0 && `${m} mnt`, (s > 0 || m === 0) && `${s} dtk`].filter(Boolean).join(' ');
}

export function formatSize(bytes: number): string {
  return `${(bytes / 1e6).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

/** Plain words for a failed row. Error strings come from sijagakali-api cctv-recorder: 'upload gagal: …' (uploader,
 *  after retries ran out), 'recorder restart' (recover), and 'klip kosong' / 'ffmpeg berhenti' / ffmpeg stderr (failed start). */
export function failureLabel(error: string | null): string {
  const e = error?.trim() ?? '';
  if (!e) return 'gagal';
  if (e.startsWith('upload gagal')) return 'gagal diunggah';
  if (e === 'recorder restart') return 'terputus saat server dimulai ulang';
  return 'kamera tidak tersambung';
}

/** Consecutive failed rows with the same plain label become one group; every other row stands alone. */
export function groupRows(rows: Recording[]): Recording[][] {
  const out: Recording[][] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (r.status === 'failed' && last?.[0].status === 'failed' && failureLabel(last[0].error) === failureLabel(r.error)) last.push(r);
    else out.push([r]);
  }
  return out;
}

const todayWIB = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function Recordings() {
  const { devices, devicesLoaded } = useLiveData();
  const { accessToken } = useAuth();
  const [selectedId, setSelectedId] = useState<string>();
  const [day, setDay] = useState(todayWIB);
  const [rows, setRows] = useState<Recording[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ url: string; title: string } | null>(null);

  const device = devices.find((d) => d.id === selectedId) ?? devices[0];
  const deviceId = device?.id;
  const slug = device?.deploymentSlug ?? getDefaultDeploymentSlug();

  useEffect(() => {
    const supabase = getSupabase();
    setPlaying(null);
    if (!devicesLoaded) return;
    if (!supabase) {
      setError('');
      setLoading(false);
      return;
    }
    if (!deviceId || !day) {
      setRows([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchRecordings(supabase, slug, deviceId, day)
      .then((r) => !cancelled && setRows(r))
      .catch((e) => !cancelled && (setRows([]), setError(errMsg(e))))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [slug, deviceId, day, reloadKey, devicesLoaded]);

  const play = useCallback(
    async (id: string) => {
      if (!accessToken) return;
      setBusy(`play:${id}`);
      try {
        const { url } = await getClipUrl(accessToken, id, false);
        setPlaying({ id, url });
      } catch (e) {
        toast.error(errMsg(e));
      } finally {
        setBusy(null);
      }
    },
    [accessToken],
  );

  const download = useCallback(
    async (id: string) => {
      if (!accessToken) return;
      setBusy(`dl:${id}`);
      try {
        const { url } = await getClipUrl(accessToken, id, true);
        window.location.href = url;
      } catch (e) {
        toast.error(errMsg(e));
      } finally {
        setBusy(null);
      }
    },
    [accessToken],
  );

  const showPhoto = useCallback(async (r: Recording, title: string) => {
    if (!r.detectImagePath) return;
    setBusy(`foto:${r.id}`);
    const url = await getSignedUrl(r.detectImagePath);
    setBusy(null);
    if (url) setPhoto({ url, title });
    else toast.error('Foto tidak bisa dibuka');
  }, []);

  return (
    <AppLayout>
      <div className="mb-4">
        <h2 className="text-lg font-bold text-foreground">Rekaman CCTV</h2>
        <p className="text-sm text-muted-foreground">Putar atau unduh rekaman per perangkat dan tanggal</p>
      </div>

      <Card className="mb-4 border-border bg-card p-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:max-w-xl">
          <Select value={deviceId} onValueChange={setSelectedId}>
            <SelectTrigger className="h-9 text-sm" aria-label="Perangkat"><SelectValue placeholder="Perangkat" /></SelectTrigger>
            <SelectContent>
              {devices.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Tanggal" className="h-9 text-sm" />
        </div>
      </Card>

      <Card className="overflow-hidden border-border bg-card">
        {loading || !devicesLoaded ? (
          <p className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Memuat rekaman…
          </p>
        ) : error !== null ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <p>{error ? `Gagal memuat rekaman: ${error}` : 'Gagal memuat rekaman.'}</p>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>Coba lagi</Button>
          </div>
        ) : !device ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Belum ada perangkat.</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Belum ada rekaman pada tanggal ini.</p>
        ) : (
          <ul>
            {groupRows(rows).map((g) => {
              const r = g[0];
              const t = TRIGGER[r.trigger];
              const mixed = g.some((x) => x.trigger !== r.trigger);
              const time = formatTimeWIB(r.startedAt);
              const inProgress = r.status === 'recording' || r.status === 'uploading';
              return (
                <li key={r.id} className="border-b border-border px-4 py-3 last:border-0">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className="font-mono text-sm text-foreground">{time}</span>
                    <span className={`inline-flex min-w-[5rem] items-center gap-1.5 text-sm ${t.text}`}>
                      {!mixed && (
                        <>
                          <span className={`h-2 w-2 rounded-full ${t.dot}`} />
                          {t.label}
                        </>
                      )}
                    </span>
                    {r.detectStatus === 'person' && (
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                        {r.personCount ? `${r.personCount} orang` : 'ada orang'}
                      </span>
                    )}
                    {r.detectStatus === 'running' && <span className="text-xs text-muted-foreground">Memeriksa…</span>}
                    {r.status === 'uploaded' ? (
                      <>
                        <span className="text-sm text-muted-foreground">
                          {r.endedAt ? formatDuration(r.startedAt, r.endedAt) : '—'}
                          {r.bytes != null && ` · ${formatSize(r.bytes)}`}
                        </span>
                        <div className="ml-auto flex gap-2">
                          {r.detectStatus === 'person' && r.detectImagePath && (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Foto orang ${time}`}
                              disabled={busy === `foto:${r.id}`}
                              onClick={() => showPhoto(r, `Foto orang · ${time}`)}
                            >
                              {busy === `foto:${r.id}` && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                              Foto
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Putar rekaman ${time} ${t.label}`}
                            disabled={busy === `play:${r.id}`}
                            onClick={() => play(r.id)}
                          >
                            {busy === `play:${r.id}` && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                            Putar
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Unduh rekaman ${time} ${t.label}`}
                            disabled={busy === `dl:${r.id}`}
                            onClick={() => download(r.id)}
                          >
                            {busy === `dl:${r.id}` && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                            Unduh
                          </Button>
                        </div>
                      </>
                    ) : inProgress ? (
                      <span className="text-sm text-muted-foreground">
                        {r.status === 'recording' ? 'sedang merekam…' : 'sedang diunggah…'}
                      </span>
                    ) : (
                      <span className="text-sm text-destructive" title={[...new Set(g.map((x) => x.error).filter(Boolean))].join('\n') || undefined}>
                        {failureLabel(r.error)}
                        {g.length > 1 && ` · ${g.length} kali · ${formatTimeWIB(g[g.length - 1].startedAt)}–${time}`}
                      </span>
                    )}
                  </div>
                  {playing?.id === r.id && (
                    <video controls autoPlay playsInline src={playing.url} className="mt-3 w-full rounded-lg border" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog open={!!photo} onOpenChange={(o) => !o && setPhoto(null)}>
        <DialogContent className="flex max-h-[96vh] w-[min(96vw,1280px)] max-w-[96vw] flex-col gap-0 overflow-hidden border-0 p-0 sm:rounded-xl">
          <DialogHeader className="shrink-0 space-y-0 border-b border-border bg-card px-4 py-3 pr-12 sm:px-5 sm:pr-14">
            <DialogTitle className="text-left text-base font-semibold sm:text-lg">{photo?.title}</DialogTitle>
            <DialogDescription className="text-left text-xs">Kotak menandai orang yang terlihat</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-black p-3">
            {photo && <img src={photo.url} alt={photo.title} className="max-h-[80vh] max-w-full object-contain" />}
          </div>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
