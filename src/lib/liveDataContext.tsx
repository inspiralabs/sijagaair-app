import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
  useCallback,
  useMemo,
} from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Device,
  AlertEvent,
  WaterReading,
  StatusLevel,
  getStatusFromLevel,
  STATUS_CONFIG,
  type DeviceCctvFormPayload,
} from './types';
import { buildAlert } from './alerts';
import { useAuth } from './authContext';
import { useSiren } from './sirenContext';
import { getDefaultDeploymentSlug } from './sijagakaliEnv';
import { getSupabase } from './supabase';
import { fetchDashboardSnapshot, fetchAlertHistory } from './sijagakali/fetchDashboard';
import { getSignedUrl } from './sijagakali/signedUrlCache';

export type LiveDataSource = 'supabase';

interface LiveDataCtx {
  devices: Device[];
  alerts: AlertEvent[];
  histories: Record<string, WaterReading[]>;
  /** Waktu data sensor terbaru dari semua perangkat (bukan waktu halaman dimuat); null = belum ada data. */
  lastUpdated: string | null;
  dataSource: LiveDataSource;
  supabaseError: string | null;
  /** true setelah fetch awal selesai (berhasil atau gagal); sebelum itu `devices` kosong karena belum dimuat. */
  devicesLoaded: boolean;
  /** Simpan IP LAN + URL streaming ke Supabase (RPC). */
  updateDeviceCctv: (deviceId: string, payload: DeviceCctvFormPayload) => Promise<void>;
  /** Resolve signed URL untuk device tertentu (agendo pada cctv_image_path). */
  refreshCctvSignedUrl: (deviceId: string) => Promise<void>;
  /** Muat ulang snapshot dashboard dari Supabase. */
  refreshDashboard: () => Promise<void>;
}

const Ctx = createContext<LiveDataCtx>({
  devices: [],
  alerts: [],
  histories: {},
  lastUpdated: null,
  dataSource: 'supabase',
  supabaseError: null,
  devicesLoaded: false,
  updateDeviceCctv: async () => {
    toast.error('Penyimpanan CCTV tidak tersedia');
  },
  refreshCctvSignedUrl: async () => {},
  refreshDashboard: async () => {},
});

const HISTORY_CAP = 200;

function isStatusLevel(s: unknown): s is StatusLevel {
  return s === 'normal' || s === 'waspada' || s === 'siaga' || s === 'bahaya';
}

function SupabaseLiveDataProvider({ children }: { children: ReactNode }) {
  const { isLoggedIn, loading: authLoading, user } = useAuth();
  /** Kunci sesi untuk refetch: setelah getSession selesai, dan lagi saat login/logout (bukan tiap refresh token). */
  const authSessionKey = user?.id ?? 'anon';
  const location = useLocation();
  const isAuthRoute = !location.pathname.startsWith('/login');
  const notificationsEnabled = (isLoggedIn || location.pathname.startsWith('/public')) && isAuthRoute;
  const notifyRef = useRef(notificationsEnabled);
  useEffect(() => {
    notifyRef.current = notificationsEnabled;
  }, [notificationsEnabled]);

  const { playFor: playSiren, playNotif } = useSiren();
  const sirenRef = useRef(playSiren);
  const notifRef2 = useRef(playNotif);
  useEffect(() => {
    sirenRef.current = playSiren;
  }, [playSiren]);
  useEffect(() => {
    notifRef2.current = playNotif;
  }, [playNotif]);

  const deploymentSlug = getDefaultDeploymentSlug();
  const slugRef = useRef(deploymentSlug);
  slugRef.current = deploymentSlug;

  const [devices, setDevices] = useState<Device[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [histories, setHistories] = useState<Record<string, WaterReading[]>>({});
  const lastUpdated = useMemo(
    () =>
      devices.reduce<string | null>(
        (max, d) => (d.lastSeen && (!max || Date.parse(d.lastSeen) > Date.parse(max)) ? d.lastSeen : max),
        null,
      ),
    [devices],
  );
  const [supabaseError, setSupabaseError] = useState<string | null>(null);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const devicesRef = useRef<Device[]>([]);
  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);

  // Fetch awal data — tunggu auth selesai memuat sesi agar JWT terpasang (hindari race anon lalu tidak refetch).
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    const supabase = getSupabase();
    if (!supabase) return;

    Promise.all([
      fetchDashboardSnapshot(supabase, deploymentSlug),
      fetchAlertHistory(supabase, deploymentSlug),
    ])
      .then(([{ devices: d, histories: h }, alertHistory]) => {
        if (cancelled) return;
        setDevices(d);
        setHistories(h);
        setAlerts(alertHistory);
        setSupabaseError(null);
        setDevicesLoaded(true);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : String(e);
        setSupabaseError(msg);
        setDevicesLoaded(true);
        toast.error('Gagal memuat data SiJagaKali', { description: msg });
      });

    return () => {
      cancelled = true;
    };
  }, [deploymentSlug, authLoading, authSessionKey]);

  // Supabase Realtime — INSERT sensor_readings (setelah sesi siap, supaya hak akses konsisten dengan fetch)
  useEffect(() => {
    if (authLoading) return;
    const supabase = getSupabase();
    if (!supabase) return;

    const channel = supabase
      .channel('sensor_readings_inserts')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'sijagakali',
          table: 'sensor_readings',
          filter: `deployment_slug=eq.${deploymentSlug}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          if (row.deployment_slug !== slugRef.current) return;
          const deviceId = String(row.device_id ?? '');
          const recordedAt = String(row.recorded_at ?? '');
          const waterLevel = Math.round(Number(row.water_level_cm ?? 0));
          const rawStatus = row.water_status;
          const cctvImagePath = (row.cctv_image_path as string | null) ?? null;
          const cctvCapturedAt = (row.cctv_captured_at as string | null) ?? null;

          const prevList = devicesRef.current;
          if (prevList.length === 0 || !prevList.some((d) => d.id === deviceId)) {
            queueMicrotask(async () => {
              const supa = getSupabase();
              if (!supa) return;
              try {
                const [{ devices: d, histories: h }, alertHistory] = await Promise.all([
                  fetchDashboardSnapshot(supa, slugRef.current),
                  fetchAlertHistory(supa, slugRef.current),
                ]);
                setDevices(d);
                setHistories(h);
                setAlerts(alertHistory);
                setSupabaseError(null);
              } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : String(e);
                setSupabaseError(msg);
              }
            });
            return;
          }

          setDevices((prev) => {
            const newAlerts: AlertEvent[] = [];
            const next = prev.map((d) => {
              if (d.id !== deviceId) return d;
              const status: StatusLevel =
                isStatusLevel(rawStatus)
                  ? rawStatus
                  : getStatusFromLevel(waterLevel, d.threshold);
              if (status !== d.status) {
                const updated: Device = {
                  ...d,
                  waterLevel,
                  status,
                  lastSeen: recordedAt,
                  rssi: typeof row.rssi === 'number' ? row.rssi : d.rssi,
                  battery: typeof row.battery_pct === 'number' ? row.battery_pct : d.battery,
                  cctvImagePath: cctvImagePath ?? d.cctvImagePath,
                  cctvCapturedAt: cctvCapturedAt ?? d.cctvCapturedAt,
                  cctvSignedUrl: cctvImagePath ? null : d.cctvSignedUrl, // akan direfresh oleh komponen yang perlu
                };
                newAlerts.push(buildAlert(updated, d.status));
              }
              return {
                ...d,
                waterLevel,
                status,
                lastSeen: recordedAt,
                rssi: typeof row.rssi === 'number' ? row.rssi : d.rssi,
                battery: typeof row.battery_pct === 'number' ? row.battery_pct : d.battery,
                cctvImagePath: cctvImagePath ?? d.cctvImagePath,
                cctvCapturedAt: cctvCapturedAt ?? d.cctvCapturedAt,
                cctvSignedUrl: cctvImagePath ? null : d.cctvSignedUrl,
              };
            });

            if (newAlerts.length) {
              queueMicrotask(() => {
                setAlerts((prevAlerts) => [...newAlerts, ...prevAlerts].slice(0, 500));
                if (!notifyRef.current) return;
                newAlerts.forEach((ev) => {
                  const cfg = STATUS_CONFIG[ev.status];
                  const fn =
                    ev.status === 'bahaya'
                      ? toast.error
                      : ev.status === 'siaga'
                        ? toast.warning
                        : ev.status === 'waspada'
                          ? toast.warning
                          : toast.success;
                  fn(`${cfg.siagaLabel} — ${ev.deviceName}`, {
                    description: ev.description,
                    duration: ev.status === 'bahaya' ? 8000 : 4000,
                  });
                  if (ev.status === 'siaga' || ev.status === 'bahaya') {
                    sirenRef.current(ev.status);
                  } else {
                    notifRef2.current(ev.status === 'waspada' ? 'warn' : 'info');
                  }
                });
              });
            }
            return next;
          });

          setHistories((prev) => {
            const copy = { ...prev };
            const arr = [...(copy[deviceId] ?? [])];
            arr.push({ timestamp: recordedAt, waterLevel });
            if (arr.length > HISTORY_CAP) arr.splice(0, arr.length - HISTORY_CAP);
            copy[deviceId] = arr;
            return copy;
          });

        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'sijagakali',
          table: 'device_configs',
          filter: `deployment_slug=eq.${deploymentSlug}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          const path = (row.last_snapshot_path as string | null) ?? null;
          const deviceId = String(row.device_id ?? '');
          setDevices((prev) =>
            prev.map((d) => {
              if (d.id !== deviceId) return d;
              // Heartbeat & galat sensor (ditulis mqtt-collector) menentukan data masih terkini atau tidak.
              const next: Device = {
                ...d,
                heartbeatAt: (row.last_seen_at as string | null) ?? null,
                sensorError: (row.last_error as string | null) ?? null,
              };
              return path && d.cctvImagePath !== path
                ? {
                    ...next,
                    cctvImagePath: path,
                    cctvCapturedAt: (row.last_snapshot_at as string | null) ?? d.cctvCapturedAt,
                    cctvSignedUrl: null,
                  }
                : next;
            })
          );
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [deploymentSlug, authSessionKey, authLoading]);

  // Resolve signed URL untuk device tertentu
  const refreshCctvSignedUrl = useCallback(async (deviceId: string) => {
    setDevices((prev) => {
      const device = prev.find((d) => d.id === deviceId);
      if (!device?.cctvImagePath) return prev;
      const path = device.cctvImagePath;
      getSignedUrl(path).then((url) => {
        setDevices((latest) =>
          latest.map((d) =>
            d.id === deviceId && d.cctvImagePath === path
              ? { ...d, cctvSignedUrl: url }
              : d
          )
        );
      });
      return prev;
    });
  }, []);

  const refreshDashboard = useCallback(async () => {
    if (authLoading) return;
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const [{ devices: d, histories: h }, alertHistory] = await Promise.all([
        fetchDashboardSnapshot(supabase, slugRef.current),
        fetchAlertHistory(supabase, slugRef.current),
      ]);
      setDevices(d);
      setHistories(h);
      setAlerts(alertHistory);
      setSupabaseError(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setSupabaseError(msg);
      toast.error('Gagal memuat ulang data', { description: msg });
      throw e;
    }
  }, [authLoading]);

  const updateDeviceCctv = useCallback(
    async (deviceId: string, payload: DeviceCctvFormPayload) => {
      const supabase = getSupabase();
      if (!supabase) {
        toast.error('Supabase tidak tersedia');
        return;
      }
      const ip = payload.cctvLocalIp.trim();
      const url = payload.streamPlaybackUrl.trim();
      const { error } = await supabase.rpc('update_device_cctv_config', {
        p_deployment_slug: deploymentSlug,
        p_device_id: deviceId,
        p_cctv_local_ip: ip.length ? ip : null,
        p_stream_playback_url: url.length ? url : null,
      });
      if (error) {
        const hint =
          /function .* does not exist|schema cache/i.test(error.message)
            ? ' Jalankan migrasi `20260212140000_rpc_update_device_cctv.sql` pada database Supabase.'
            : '';
        toast.error('Gagal menyimpan CCTV', { description: `${error.message}${hint}` });
        throw error;
      }
      setDevices((prev) =>
        prev.map((d) =>
          d.id === deviceId
            ? { ...d, cctvLocalIp: ip || undefined, cctvUrl: url || undefined }
            : d
        )
      );
      toast.success('Konfigurasi CCTV disimpan.');
    },
    [deploymentSlug]
  );

  return (
    <Ctx.Provider
      value={{
        devices,
        alerts,
        histories,
        lastUpdated,
        dataSource: 'supabase',
        supabaseError,
        devicesLoaded,
        updateDeviceCctv,
        refreshCctvSignedUrl,
        refreshDashboard,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function LiveDataProvider({ children }: { children: ReactNode }) {
  return <SupabaseLiveDataProvider>{children}</SupabaseLiveDataProvider>;
}

export const useLiveData = () => useContext(Ctx);
