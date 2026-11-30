import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => ({ recordVideo: vi.fn() }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/recording/api', () => api);
vi.mock('@/lib/authContext', () => ({ useAuth: () => ({ accessToken: 'tkn' }) }));
vi.mock('sonner', () => ({ toast: toastMock }));

import { RecordVideoButton } from './RecordVideoButton';

const renderBtn = (disabled = false) =>
  render(
    <MemoryRouter>
      <RecordVideoButton deviceId="node-001" deploymentSlug="slug" disabled={disabled} />
    </MemoryRouter>,
  );

describe('RecordVideoButton', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('records 1 minute by default and shows where to find the clip', async () => {
    api.recordVideo.mockResolvedValue({ ok: true, until: '2026-11-30T03:01:15Z' });
    renderBtn();
    fireEvent.click(screen.getByRole('button', { name: /rekam video/i }));
    await waitFor(() => expect(api.recordVideo).toHaveBeenCalledWith('tkn', 'node-001', 'slug', 60));
    expect(await screen.findByText(/sedang merekam sampai/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /halaman rekaman/i }).getAttribute('href')).toBe('/recordings');
  });

  it('shows the API reason when recording is refused', async () => {
    api.recordVideo.mockRejectedValue(new Error('Kuota internet lokasi hampir habis, rekaman ditahan.'));
    renderBtn();
    fireEvent.click(screen.getByRole('button', { name: /rekam video/i }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith('Kuota internet lokasi hampir habis, rekaman ditahan.'));
    expect(screen.queryByText(/sedang merekam sampai/i)).toBeNull();
  });

  it('is disabled without a camera IP', () => {
    renderBtn(true);
    expect((screen.getByRole('button', { name: /rekam video/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
