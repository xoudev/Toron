import { describe, expect, it } from 'vitest';

import { digestCounts, digestWindowOpen } from './digest.ts';
import type { WorkItem } from './work.ts';

const item = (due: string | null) => ({ kind: 'action', id: due ?? 'x', title: 'Action', due, detail: null }) as unknown as WorkItem;

describe('récapitulatif hebdomadaire', () => {
  it('part le lundi entre 8 h et 18 h à Paris, en été comme en hiver', () => {
    expect(digestWindowOpen(new Date('2026-12-21T07:00:00Z'))).toBe(true); // lundi 8 h (hiver)
    expect(digestWindowOpen(new Date('2026-12-21T06:59:00Z'))).toBe(false);
    expect(digestWindowOpen(new Date('2026-07-06T06:00:00Z'))).toBe(true); // lundi 8 h (été)
    expect(digestWindowOpen(new Date('2026-07-06T16:00:00Z'))).toBe(false); // 18 h
    expect(digestWindowOpen(new Date('2026-12-22T09:00:00Z'))).toBe(false); // mardi
    expect(digestWindowOpen(new Date('2026-12-20T23:30:00Z'))).toBe(false); // lundi 0 h 30
  });

  it('compte retards et échéances sous 7 jours, et se tait s’il n’y a rien', () => {
    const today = '2026-12-21';
    expect(digestCounts([item('2026-12-01'), item('2026-12-20'), item('2026-12-21'), item('2026-12-28'), item('2027-03-01'), item(null)], today))
      .toEqual({ enRetard: 2, sousSeptJours: 2 });
    expect(digestCounts([item('2027-03-01'), item(null)], today)).toBeNull();
    expect(digestCounts([], today)).toBeNull();
  });
});
