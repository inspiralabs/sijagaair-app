import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Recording } from '@/lib/recording/types';

const mocks = vi.hoisted(() => ({
  fetchRecordings: vi.fn(),
  getClipUrl: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/recording/api', () => ({
  fetchRecordings: mocks.fetchRecordings,
  getClipUrl: mocks.getClipUrl,
}));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({}) }));
vi.mock('@/lib/authContext', () => ({ useAuth: () => ({ accessToken: 'tok' }) }));
vi.mock('@/lib/liveDataContext', () => ({
  useLiveData: () => ({ devices: [{ id: 'dev1', name: 'Kali Bojong', deploymentSlug: 'bojong' }] }),
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

import Recordings, { formatDuration, formatSize } from './Recordings';

const rec = (over: Partial<Recording>): Recording => ({
  id: 'r1',
  trigger: 'human',
  startedAt: '2026-11-29T07:32:00Z',
  endedAt: '2026-11-29T07:33:20Z',
  bytes: 5_200_000,
  status: 'uploaded',
  error: null,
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

describe('Recordings page', () => {
  beforeEach(() => {
    mocks.fetchRecordings.mockReset();
    mocks.getClipUrl.mockReset();
    mocks.toastError.mockReset();
  });
  afterEach(cleanup);

  it('lists recordings with trigger and status labels', async () => {
    mocks.fetchRecordings.mockResolvedValue([
      rec({ id: 'a' }),
      rec({ id: 'b', trigger: 'siaga', status: 'recording', endedAt: null, bytes: null }),
      rec({ id: 'c', status: 'failed', error: 'R2 down', endedAt: null, bytes: null }),
    ]);
    render(<Recordings />);
    expect(await screen.findAllByText('Orang')).toHaveLength(2);
    expect(screen.getByText('Siaga')).toBeInTheDocument();
    expect(screen.getByText('sedang merekam…')).toBeInTheDocument();
    expect(screen.getByText('gagal diunggah')).toHaveAttribute('title', 'R2 down');
    expect(screen.getAllByText('14.32')).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /Putar/ })).toHaveLength(1);
    expect(mocks.fetchRecordings).toHaveBeenCalledWith(expect.anything(), 'bojong', 'dev1', expect.stringMatching(/^\d{4}-\d\d-\d\d$/));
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
});
