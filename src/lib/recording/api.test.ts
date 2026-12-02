import { describe, it, expect, vi } from 'vitest';
import type { SijagakaliClient } from '../supabase';
import { fetchRecordings } from './api';

describe('fetchRecordings', () => {
  it('selects and maps the person-detection columns', async () => {
    const q: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const k of ['from', 'select', 'eq', 'gte', 'lt', 'order']) q[k] = vi.fn(() => q);
    q.limit = vi.fn().mockResolvedValue({
      data: [
        { id: 1, trigger: 'human', started_at: 's', ended_at: null, bytes: '10', status: 'uploaded', error: null,
          detect_status: 'person', person_count: 3, detect_image_path: 'detections/b/d/1.jpg' },
        { id: 2, trigger: 'siaga', started_at: 's', ended_at: null, bytes: null, status: 'uploaded', error: null },
      ],
      error: null,
    });
    const rows = await fetchRecordings(q as unknown as SijagakaliClient, 'b', 'd', '2026-12-01');
    expect(q.select.mock.calls[0][0]).toContain('detect_status, person_count, detect_image_path');
    expect(rows[0]).toMatchObject({ detectStatus: 'person', personCount: 3, detectImagePath: 'detections/b/d/1.jpg' });
    expect(rows[1]).toMatchObject({ detectStatus: null, personCount: null, detectImagePath: null });
  });
});
