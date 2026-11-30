import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clapperboard } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/lib/authContext';
import { recordVideo } from '@/lib/recording/api';
import { formatTimeWIB } from '@/lib/utils';

const DURATIONS = [
  { sec: 30, label: '30 detik' },
  { sec: 60, label: '1 menit' },
  { sec: 120, label: '2 menit' },
  { sec: 300, label: '5 menit' },
];

/** Tombol "Rekam video" di samping "Ambil snapshot": rekam manual, klip masuk halaman Rekaman (label Manual). */
export function RecordVideoButton({ deviceId, deploymentSlug, disabled }: { deviceId: string; deploymentSlug: string; disabled: boolean }) {
  const { accessToken } = useAuth();
  const [seconds, setSeconds] = useState(60);
  const [busy, setBusy] = useState(false);
  const [until, setUntil] = useState<string | null>(null);

  const handleRecord = async () => {
    if (!accessToken) return;
    setBusy(true);
    try {
      const res = await recordVideo(accessToken, deviceId, deploymentSlug, seconds);
      setUntil(res.until);
      toast.success('Rekaman dimulai. Klip muncul di halaman Rekaman setelah selesai.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memulai rekaman');
    } finally {
      setBusy(false);
    }
  };

  const recording = until !== null && Date.parse(until) > Date.now();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={String(seconds)} onValueChange={(v) => setSeconds(Number(v))} disabled={disabled || busy}>
          <SelectTrigger className="h-10 w-32" aria-label="Durasi rekam video">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DURATIONS.map((d) => (
              <SelectItem key={d.sec} value={String(d.sec)}>{d.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" disabled={disabled || busy} onClick={handleRecord} className="gap-2">
          <Clapperboard className="h-4 w-4" />
          {busy ? 'Memulai...' : 'Rekam video'}
        </Button>
      </div>
      {recording && (
        <p className="text-sm text-muted-foreground" role="status">
          Sedang merekam sampai {formatTimeWIB(until)} WIB ·{' '}
          <Link to="/recordings" className="text-primary underline">Lihat di halaman Rekaman</Link>
        </p>
      )}
    </div>
  );
}
