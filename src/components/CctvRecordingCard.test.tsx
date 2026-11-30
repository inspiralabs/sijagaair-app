import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { RecConfig, SiteQuota } from '@/lib/recording/types';

const api = vi.hoisted(() => ({
  fetchRecConfig: vi.fn(),
  fetchSiteQuota: vi.fn(),
  saveRecSettings: vi.fn(),
  overrideQuota: vi.fn(),
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));

vi.mock('@/lib/recording/api', () => api);
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({}) }));
vi.mock('@/lib/authContext', () => ({ useAuth: () => ({ accessToken: 'tkn' }) }));
vi.mock('sonner', () => ({ toast: toastMock }));

import { CctvRecordingCard } from './CctvRecordingCard';

const cfg = (o: Partial<RecConfig> = {}): RecConfig => ({
  recEnabled: false,
  recHumanEnabled: true,
  recHumanPostSec: 60,
  recWaspadaClipMin: 2,
  recWaspadaEveryMin: 15,
  recSiagaClipMin: 2,
  recSiagaEveryMin: 5,
  recBahayaClipMin: 2,
  recBahayaEveryMin: 0,
  recFloodDailyCapMb: 3000,
  recQuotaReserveMb: 1000,
  cctvBitrateKbps: 512,
  ...o,
});

const quota = (o: Partial<SiteQuota> = {}): SiteQuota => ({
  deploymentSlug: 'slug',
  routerTotalBytes: 1,
  routerReadAt: new Date().toISOString(),
  monthKey: '2026-11',
  monthBytes: 5.2e9,
  bytesSinceSms: 0,
  smsText: 'Sisa kuota 300 MB',
  smsAt: '2026-11-25T02:14:00Z',
  smsRemainingMb: 5000,
  smsCount: 1,
  overrideAt: null,
  updatedAt: null,
  packageName: null,
  packageExpiresAt: null,
  ...o,
});

const setup = (c: RecConfig, q: SiteQuota | null) => {
  api.fetchRecConfig.mockResolvedValue(c);
  api.fetchSiteQuota.mockResolvedValue(q);
  render(<CctvRecordingCard deviceId="dev1" deploymentSlug="slug" />);
};

beforeEach(() => {
  vi.clearAllMocks();
  // Radix Select needs these in jsdom.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

describe('CctvRecordingCard', () => {
  it('shows loading, then default config with main switch off', async () => {
    setup(cfg(), quota());
    expect(screen.getByText('Memuat pengaturan rekaman…')).toBeInTheDocument();
    expect(await screen.findByText('Disimpan 30 hari')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Rekaman aktif' })).toHaveAttribute('aria-checked', 'false');
  });

  it('offers a retry when loading fails', async () => {
    api.fetchRecConfig.mockRejectedValueOnce(new Error('boom'));
    api.fetchSiteQuota.mockResolvedValue(null);
    render(<CctvRecordingCard deviceId="dev1" deploymentSlug="slug" />);
    api.fetchRecConfig.mockResolvedValue(cfg());
    fireEvent.click(await screen.findByRole('button', { name: 'Coba lagi' }));
    expect(await screen.findByText('Disimpan 30 hari')).toBeInTheDocument();
  });

  it('low quota: red box, and "Lanjutkan rekaman" asks first, then calls overrideQuota and reloads quota', async () => {
    setup(cfg({ recEnabled: true }), quota({ smsRemainingMb: 300 }));
    expect(await screen.findByText('Rekaman berhenti: kuota hampir habis')).toBeInTheDocument();
    api.overrideQuota.mockResolvedValue({ ok: true, override_at: 'x' });
    fireEvent.click(screen.getByRole('button', { name: 'Lanjutkan rekaman' }));
    expect(await screen.findByText('Lanjutkan rekaman?')).toBeInTheDocument();
    expect(screen.getByText(/sampai ada SMS kuota baru dari Tri\. Kalau kuota habis, sensor air ikut putus\./)).toBeInTheDocument();
    expect(api.overrideQuota).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Lanjutkan' }));
    await waitFor(() => expect(api.overrideQuota).toHaveBeenCalledWith('tkn', 'slug'));
    await waitFor(() => expect(api.fetchSiteQuota).toHaveBeenCalledTimes(2));
    expect(toastMock.success).toHaveBeenCalled();
  });

  it('cancelling the confirmation does not resume recording', async () => {
    setup(cfg({ recEnabled: true }), quota({ smsRemainingMb: 300 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Lanjutkan rekaman' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByText('Lanjutkan rekaman?')).toBeNull());
    expect(api.overrideQuota).not.toHaveBeenCalled();
  });

  it('stale quota: amber box without button', async () => {
    setup(cfg({ recEnabled: true }), quota({ routerReadAt: '2020-01-01T00:00:00Z' }));
    expect(await screen.findByText('Info kuota tidak terbaca dari router')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lanjutkan rekaman' })).toBeNull();
  });

  it('no paused boxes while recording is switched off', async () => {
    setup(cfg({ recEnabled: false }), quota({ smsRemainingMb: 300 }));
    await screen.findByText('Disimpan 30 hari');
    expect(screen.queryByText('Rekaman berhenti: kuota hampir habis')).toBeNull();
  });

  it('no SMS with numbers: shows the placeholder instead of a number', async () => {
    setup(cfg(), quota({ smsRemainingMb: null, smsAt: null, smsText: null }));
    expect(await screen.findByText('Belum ada info sisa kuota dari Tri')).toBeInTheDocument();
  });

  it('shows remaining quota and usage since the Tri SMS', async () => {
    setup(cfg(), quota({ smsRemainingMb: 10900, bytesSinceSms: 1.2e9 }));
    expect(await screen.findByText('±9,7 GB')).toBeInTheDocument();
    expect(screen.getByText('Terpakai sejak SMS Tri: 1,2 GB')).toBeInTheDocument();
    expect(screen.queryByText(/bulan ini/)).toBeNull();
  });

  it('hides usage since SMS when there is no SMS', async () => {
    setup(cfg(), quota({ smsRemainingMb: null, smsAt: null, smsText: null }));
    await screen.findByText('Belum ada info sisa kuota dari Tri');
    expect(screen.queryByText(/Terpakai sejak SMS/)).toBeNull();
  });

  it('days estimate uses the 0,75 GB/day baseline', async () => {
    const noFlood = { recWaspadaClipMin: 0, recSiagaClipMin: 0, recBahayaClipMin: 0 };
    setup(cfg(noFlood), quota({ smsRemainingMb: 8500 })); // 7,5 GB usable above the 1 GB reserve
    await screen.findByText('Disimpan 30 hari');
    expect(screen.getByText(/Sisa kuota cukup untuk/).textContent).toBe('Sisa kuota cukup untuk ±10 hari banjir Bahaya, atau ±10 hari Siaga.');
  });

  it('hides the days estimate when nothing is left above the reserve', async () => {
    setup(cfg(), quota({ smsRemainingMb: 900 }));
    await screen.findByText('Disimpan 30 hari');
    expect(screen.queryByText(/Sisa kuota cukup untuk/)).toBeNull();
  });

  it('changing "1 menit" to "2 menit" then Simpan saves recHumanPostSec 120', async () => {
    setup(cfg({ recEnabled: true }), quota());
    api.saveRecSettings.mockResolvedValue(undefined);
    const trigger = await screen.findByRole('combobox', { name: 'Lama rekam setelah orang pergi' });
    expect(trigger).toHaveTextContent('1 menit');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: '2 menit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(api.saveRecSettings).toHaveBeenCalled());
    expect(api.saveRecSettings).toHaveBeenCalledWith('tkn', 'dev1', 'slug', cfg({ recEnabled: true, recHumanPostSec: 120 }));
    expect(toastMock.success).toHaveBeenCalledWith('Pengaturan rekaman disimpan');
  });

  it('shows the API error as returned when saving fails', async () => {
    setup(cfg(), quota());
    api.saveRecSettings.mockRejectedValue(new Error('rec_waspada_every_min minimal 1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith('rec_waspada_every_min minimal 1'));
  });

  it('continuous toggle saves every = 0 for Siaga', async () => {
    setup(cfg(), quota());
    api.saveRecSettings.mockResolvedValue(undefined);
    fireEvent.click(await screen.findByRole('switch', { name: 'Siaga: rekam terus' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(api.saveRecSettings).toHaveBeenCalled());
    expect(api.saveRecSettings.mock.calls[0][3]).toMatchObject({ recSiagaEveryMin: 0, recBahayaEveryMin: 0 });
  });

  it('blocks save with a toast when a number field is emptied (no silent 0)', async () => {
    setup(cfg(), quota());
    fireEvent.change(await screen.findByLabelText('Jarak rekam Siaga (menit)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(toastMock.error).toHaveBeenCalledWith('Isi semua angka dulu.');
    expect(api.saveRecSettings).not.toHaveBeenCalled();
  });

  it('blocks save when a minute field has decimals', async () => {
    setup(cfg(), quota());
    fireEvent.change(await screen.findByLabelText('Lama rekam Siaga (menit)'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(toastMock.error).toHaveBeenCalledWith('Isi menit dengan angka bulat.');
    expect(api.saveRecSettings).not.toHaveBeenCalled();
  });

  it('blocks save when bitrate has decimals', async () => {
    setup(cfg(), quota());
    fireEvent.change(await screen.findByLabelText('Bitrate kamera (kbps)'), { target: { value: '512.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(toastMock.error).toHaveBeenCalledWith('Bitrate harus angka bulat.');
    expect(api.saveRecSettings).not.toHaveBeenCalled();
  });

  it('allows a decimal GB cap', async () => {
    setup(cfg(), quota());
    api.saveRecSettings.mockResolvedValue(undefined);
    fireEvent.change(await screen.findByLabelText('Batas harian (GB)'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(api.saveRecSettings).toHaveBeenCalled());
    expect(api.saveRecSettings.mock.calls[0][3]).toMatchObject({ recFloodDailyCapMb: 500 });
  });

  it('blocks save when clip is longer than the interval', async () => {
    setup(cfg(), quota());
    fireEvent.change(await screen.findByLabelText('Lama rekam Waspada (menit)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(toastMock.error).toHaveBeenCalledWith('Lama rekam tidak boleh lebih dari jaraknya.');
    expect(api.saveRecSettings).not.toHaveBeenCalled();
  });

  it('turning Terus on with clip 0 sets clip to 2', async () => {
    setup(cfg({ recSiagaClipMin: 0 }), quota());
    api.saveRecSettings.mockResolvedValue(undefined);
    fireEvent.click(await screen.findByRole('switch', { name: 'Siaga: rekam terus' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(api.saveRecSettings).toHaveBeenCalled());
    expect(api.saveRecSettings.mock.calls[0][3]).toMatchObject({ recSiagaClipMin: 2, recSiagaEveryMin: 0 });
  });

  it('ignores a stale load response after the device changes', async () => {
    let resolveOld!: (c: RecConfig) => void;
    api.fetchRecConfig.mockImplementationOnce(() => new Promise<RecConfig>((r) => (resolveOld = r)));
    api.fetchSiteQuota.mockResolvedValue(quota());
    const { rerender } = render(<CctvRecordingCard deviceId="old" deploymentSlug="slug" />);
    api.fetchRecConfig.mockResolvedValueOnce(cfg({ recHumanPostSec: 120 }));
    rerender(<CctvRecordingCard deviceId="new" deploymentSlug="slug" />);
    expect(await screen.findByRole('combobox', { name: 'Lama rekam setelah orang pergi' })).toHaveTextContent('2 menit');
    resolveOld(cfg({ recHumanPostSec: 300 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('combobox', { name: 'Lama rekam setelah orang pergi' })).toHaveTextContent('2 menit');
  });
});

describe('CctvRecordingCard package expiry', () => {
  afterEach(() => cleanup());
  it('shows when the Tri package expires', async () => {
    api.fetchRecConfig.mockResolvedValue(cfg());
    api.fetchSiteQuota.mockResolvedValue(quota({ packageName: 'Happy 310GB', packageExpiresAt: '2026-12-27T13:11:00Z' }));
    render(<CctvRecordingCard deviceId="node-001" deploymentSlug="slug" />);
    expect(await screen.findByText(/Paket aktif sampai/)).toBeTruthy();
  });
});
