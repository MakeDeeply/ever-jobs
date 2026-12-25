import {
  isBoardOnlyDepth,
  resolveDescriptionDepthBudget,
} from '../src/utils/description-depth';

describe('description-depth helper (Spec 5177)', () => {
  describe('isBoardOnlyDepth', () => {
    it('returns true only for "board"', () => {
      expect(isBoardOnlyDepth('board')).toBe(true);
      expect(isBoardOnlyDepth('detail-25')).toBe(false);
      expect(isBoardOnlyDepth('detail-all')).toBe(false);
      expect(isBoardOnlyDepth(undefined)).toBe(false);
    });
  });

  describe('resolveDescriptionDepthBudget', () => {
    it('returns 0 for "board" regardless of defaultBudget or maxBudget', () => {
      expect(resolveDescriptionDepthBudget('board', { defaultBudget: 100, maxBudget: 500 })).toBe(0);
      expect(resolveDescriptionDepthBudget('board', { defaultBudget: Infinity })).toBe(0);
    });

    it('returns min(25, maxBudget) for "detail-25"', () => {
      expect(resolveDescriptionDepthBudget('detail-25', { defaultBudget: 100, maxBudget: 500 })).toBe(25);
      expect(resolveDescriptionDepthBudget('detail-25', { defaultBudget: 100, maxBudget: 10 })).toBe(10);
      expect(resolveDescriptionDepthBudget('detail-25', { defaultBudget: 0 })).toBe(25);
    });

    it('returns maxBudget (or MAX_SAFE_INTEGER) for "detail-all"', () => {
      expect(resolveDescriptionDepthBudget('detail-all', { defaultBudget: 25, maxBudget: 200 })).toBe(200);
      expect(resolveDescriptionDepthBudget('detail-all', { defaultBudget: 25 })).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('preserves defaultBudget when unset', () => {
      expect(resolveDescriptionDepthBudget(undefined, { defaultBudget: 50, maxBudget: 200 })).toBe(50);
      expect(resolveDescriptionDepthBudget(undefined, { defaultBudget: 50, maxBudget: 20 })).toBe(20);
      expect(resolveDescriptionDepthBudget(undefined, { defaultBudget: Infinity, maxBudget: 80 })).toBe(80);
      expect(resolveDescriptionDepthBudget(undefined, { defaultBudget: 0 })).toBe(0);
    });
  });
});
