import { motionDuration } from '../useReducedMotion';

describe('motion helpers', () => {
  it('returns the requested duration when motion is allowed', () => {
    expect(motionDuration(false, 180)).toBe(180);
    expect(motionDuration(false, 0)).toBe(0);
  });

  it('collapses every duration to zero under reduce-motion', () => {
    expect(motionDuration(true, 180)).toBe(0);
    expect(motionDuration(true, 750)).toBe(0);
  });
});
