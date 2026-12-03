import { describe, it, expect } from 'vitest';
import { distToSegment } from '@/lib/geometry';

describe('distToSegment', () => {
  it('computes perpendicular distance to a horizontal segment', () => {
    expect(distToSegment(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 5);
  });

  it('computes distance to endpoints when projection lies outside segment', () => {
    expect(distToSegment(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5, 5);
    expect(distToSegment(13, 4, 0, 0, 10, 0)).toBeCloseTo(5, 5);
  });

  it('handles degenerate zero-length segments', () => {
    expect(distToSegment(3, 4, 0, 0, 0, 0)).toBeCloseTo(5, 5);
  });
});
