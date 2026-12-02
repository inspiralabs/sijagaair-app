export type RecConfig = {
  recEnabled: boolean;
  recHumanEnabled: boolean;
  recHumanPostSec: number;
  recWaspadaClipMin: number;
  recWaspadaEveryMin: number;
  recSiagaClipMin: number;
  recSiagaEveryMin: number;
  recBahayaClipMin: number;
  recBahayaEveryMin: number;
  recFloodDailyCapMb: number;
  recQuotaReserveMb: number;
  cctvBitrateKbps: number;
};

export type SiteQuota = {
  deploymentSlug: string;
  routerTotalBytes: number | null;
  routerReadAt: string | null;
  monthKey: string | null;
  monthBytes: number;
  bytesSinceSms: number;
  smsText: string | null;
  smsAt: string | null;
  smsRemainingMb: number | null;
  smsCount: number;
  overrideAt: string | null;
  updatedAt: string | null;
  packageName: string | null;
  packageExpiresAt: string | null;
};

export type Recording = {
  id: string;
  trigger: 'human' | 'waspada' | 'siaga' | 'bahaya' | 'manual';
  startedAt: string;
  endedAt: string | null;
  bytes: number | null;
  status: 'recording' | 'uploading' | 'uploaded' | 'failed';
  error: string | null;
  /** Hasil cek YOLO di server untuk klip 'human'; null = belum/tidak dicek. */
  detectStatus: 'running' | 'person' | 'none' | 'error' | null;
  personCount: number | null;
  /** Path di bucket gambar CCTV, foto dengan kotak di tiap orang. */
  detectImagePath: string | null;
};
