import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Recording } from '@/lib/recording/types';

const mocks = vi.hoisted(() => ({
  fetchRecordings: vi.fn(),
  getClipUrl: vi.fn(),
  getSignedUrl: vi.fn(),
  toastError: vi.fn(),
  supabase: { current: {} as object | null },
  live: { devices: [{ id: 'dev1', name: 'Kali Bojong', deploymentSlug: 'bojong' }] as object[], devicesLoaded: true },
}));

vi.mock('@/lib/recording/api', () => ({
  fetchRecordings: mocks.fetchRecordings,
  getClipUrl: mocks.getClipUrl,
}));
vi.mock('@/lib/sijagakali/signedUrlCache', () => ({ getSignedUrl: mocks.getSignedUrl }));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => mocks.supabase.current }));
vi.mock('@/lib/authContext', () => ({ useAuth: () => ({ accessToken: 'tok' }) }));
vi.mock('@/lib/liveDataContext', () => ({
  useLiveData: () => mocks.live,
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

import Recordings, { failureLabel, formatDuration, formatSize, groupRows } from './Recordings';

const rec = (over: Partial<Recording>): Recording => ({
  id: 'r1',
  trigger: 'human',
  startedAt: '2026-11-29T07:32:00Z',
  endedAt: '2026-11-29T07:33:20Z',
  bytes: 5_200_000,
  status: 'uploaded',
  error: null,
  detectStatus: null,
  personCount: null,
  detectImagePath: null,
  ...over,
});

describe('format helpers', () => {
  it('formats duration', () => {
    expect(formatDuration('2026-11-29T07:32:00Z', '2026-11-29T07:33:20Z')).toBe('1 mnt 20 dtk');
    expect(formatDuration('2026-11-29T07:32:00Z', '2026-11-29T07:32:45Z')).toBe('45 dtk');
    expect(formatDuration('2026-11-29T07:32:00Z', '2026-11-29T07:34:00Z')).toBe('2 mnt');
  });
  it('formats size', () => {
    expect(formatSize(5_200_000)).toBe('5,2 MB');
  });
});

describe('failure labels', () => {
  it('maps backend error strings to plain words', () => {
    expect(failureLabel('ffmpeg berhenti')).toBe('kamera tidak tersambung');
    expect(failureLabel('klip kosong')).toBe('kamera tidak tersambung');
    expect(failureLabel('rtsp://cam: Connection timed out')).toBe('kamera tidak tersambung');
    expect(failureLabel('upload gagal: R2 503')).toBe('gagal diunggah');
    expect(failureLabel('recorder restart')).toBe('terputus saat server dimulai ulang');
    expect(failureLabel(null)).toBe('gagal');
    expect(failureLabel('  ')).toBe('gagal');
  });

  it('groups consecutive failures with the same label only', () => {
    const f = (id: string, error: string) => rec({ id, status: 'failed', error });
    const g = groupRows([f('1', 'ffmpeg berhenti'), f('2', 'klip kosong'), rec({ id: '3' }), f('4', 'ffmpeg berhenti'), f('5', 'upload gagal: x')]);
    expect(g.map((x) => x.map((r) => r.id))).toEqual([['1', '2'], ['3'], ['4'], ['5']]);
  });
});

describe('Recordings page', () => {
  beforeEach(() => {
    mocks.fetchRecordings.mockReset();
    mocks.getClipUrl.mockReset();
    mocks.getSignedUrl.mockReset();
    mocks.toastError.mockReset();
    mocks.supabase.current = {};
    mocks.live.devices = [{ id: 'dev1', name: 'Kali Bojong', deploymentSlug: 'bojong' }];
    mocks.live.devicesLoaded = true;
  });
  afterEach(cleanup);

  it('lists recordings with trigger and status labels', async () => {
    mocks.fetchRecordings.mockResolvedValue([
      rec({ id: 'a' }),
      rec({ id: 'b', trigger: 'siaga', status: 'recording', endedAt: null, bytes: null }),
      rec({ id: 'c', status: 'failed', error: 'upload gagal: R2 down', endedAt: null, bytes: null }),
    ]);
    render(<Recordings />);
    expect(await screen.findAllByText('Orang')).toHaveLength(2);
    expect(screen.getByText('Siaga')).toBeInTheDocument();
    expect(screen.getByText('sedang merekam…')).toBeInTheDocument();
    expect(screen.getByText('gagal diunggah')).toHaveAttribute('title', 'upload gagal: R2 down');
    expect(screen.getAllByText('14.32')).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /Putar/ })).toHaveLength(1);
    expect(mocks.fetchRecordings).toHaveBeenCalledWith(expect.anything(), 'bojong', 'dev1', expect.stringMatching(/^\d{4}-\d\d-\d\d$/));
  });

  it('collapses repeated camera failures into one line', async () => {
    const f = (id: string, startedAt: string, error: string) => rec({ id, startedAt, status: 'failed', error, endedAt: null, bytes: null });
    mocks.fetchRecordings.mockResolvedValue([
      f('x3', '2026-11-29T03:10:00Z', 'Connection refused'),
      f('x2', '2026-11-29T02:40:00Z', 'ffmpeg berhenti'),
      f('x1', '2026-11-29T02:05:00Z', 'ffmpeg berhenti'),
    ]);
    render(<Recordings />);
    const line = await screen.findByText('kamera tidak tersambung · 3 kali · 09.05–10.10');
    expect(line).toHaveAttribute('title', 'Connection refused\nffmpeg berhenti');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('plays a clip inline', async () => {
    mocks.fetchRecordings.mockResolvedValue([rec({ id: 'a' })]);
    mocks.getClipUrl.mockResolvedValue({ url: 'https://r2/x.mp4', expiresIn: 300 });
    const { container } = render(<Recordings />);
    fireEvent.click(await screen.findByRole('button', { name: /Putar rekaman 14\.32/ }));
    await waitFor(() => expect(container.querySelector('video')).toBeInTheDocument());
    expect(mocks.getClipUrl).toHaveBeenCalledWith('tok', 'a', false);
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://r2/x.mp4');
  });

  it('shows the API error in a toast when play fails', async () => {
    mocks.fetchRecordings.mockResolvedValue([rec({ id: 'a' })]);
    mocks.getClipUrl.mockRejectedValue(new Error('R2 belum dikonfigurasi'));
    const { container } = render(<Recordings />);
    fireEvent.click(await screen.findByRole('button', { name: /Putar rekaman/ }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('R2 belum dikonfigurasi'));
    expect(container.querySelector('video')).toBeNull();
  });

  it('fetches a download URL on click', async () => {
    mocks.fetchRecordings.mockResolvedValue([rec({ id: 'a' })]);
    mocks.getClipUrl.mockResolvedValue({ url: 'https://r2/x.mp4?dl=1', expiresIn: 300 });
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { href: '' }, writable: true, configurable: true });
    render(<Recordings />);
    fireEvent.click(await screen.findByRole('button', { name: /Unduh rekaman 14\.32/ }));
    await waitFor(() => expect(window.location.href).toBe('https://r2/x.mp4?dl=1'));
    expect(mocks.getClipUrl).toHaveBeenCalledWith('tok', 'a', true);
    Object.defineProperty(window, 'location', { value: original, writable: true, configurable: true });
  });

  it('shows the person count and opens the detection photo', async () => {
    mocks.fetchRecordings.mockResolvedValue([
      rec({ id: 'a', detectStatus: 'person', personCount: 2, detectImagePath: 'detections/bojong/dev1/a.jpg' }),
      rec({ id: 'b', detectStatus: 'running' }),
      rec({ id: 'c', detectStatus: 'none' }),
    ]);
    mocks.getSignedUrl.mockResolvedValue('https://storage/a.jpg');
    render(<Recordings />);
    expect(await screen.findByText('2 orang')).toBeInTheDocument();
    expect(screen.getByText('Memeriksa…')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Foto/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Foto orang 14.32' }));
    expect(await screen.findByRole('img', { name: 'Foto orang · 14.32' })).toHaveAttribute('src', 'https://storage/a.jpg');
    expect(mocks.getSignedUrl).toHaveBeenCalledWith('detections/bojong/dev1/a.jpg');
  });

  it('toasts when the detection photo cannot be opened', async () => {
    mocks.fetchRecordings.mockResolvedValue([rec({ id: 'a', detectStatus: 'person', personCount: 1, detectImagePath: 'x.jpg' })]);
    mocks.getSignedUrl.mockResolvedValue(null);
    render(<Recordings />);
    fireEvent.click(await screen.findByRole('button', { name: /Foto orang/ }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Foto tidak bisa dibuka'));
  });

  it('shows empty text', async () => {
    mocks.fetchRecordings.mockResolvedValue([]);
    render(<Recordings />);
    expect(await screen.findByText('Belum ada rekaman pada tanggal ini.')).toBeInTheDocument();
  });

  it('shows an error with retry', async () => {
    mocks.fetchRecordings.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([]);
    render(<Recordings />);
    expect(await screen.findByText('Gagal memuat rekaman: boom')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(await screen.findByText('Belum ada rekaman pada tanggal ini.')).toBeInTheDocument();
  });

  it('keeps loading while devices are still loading', () => {
    mocks.live.devices = [];
    mocks.live.devicesLoaded = false;
    render(<Recordings />);
    expect(screen.getByText('Memuat rekaman…')).toBeInTheDocument();
    expect(screen.queryByText(/Belum ada/)).toBeNull();
    expect(mocks.fetchRecordings).not.toHaveBeenCalled();
  });

  it('says there are no devices when the list is empty', async () => {
    mocks.live.devices = [];
    render(<Recordings />);
    expect(await screen.findByText('Belum ada perangkat.')).toBeInTheDocument();
    expect(screen.queryByText('Belum ada rekaman pada tanggal ini.')).toBeNull();
  });

  it('shows an error with retry when supabase is not configured', async () => {
    mocks.supabase.current = null;
    render(<Recordings />);
    expect(await screen.findByText('Gagal memuat rekaman.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument();
  });
});
