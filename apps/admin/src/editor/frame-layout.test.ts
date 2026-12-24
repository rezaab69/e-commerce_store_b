import { describe, expect, it } from 'vitest';

import { frameLayout } from './frame-layout.ts';

describe('the preview’s size (P5.1.6)', () => {
  const pane = { width: 640, height: 600 };

  it('scales a page wider than the pane to fit, at the pane’s full height', () => {
    expect(frameLayout(pane, 'desktop', 'fit')).toEqual({
      page: { width: 1_280, height: 1_200 },
      scale: 0.5,
      shown: { width: 640, height: 600 },
    });
  });

  it('never scales a page up', () => {
    expect(frameLayout(pane, 'mobile', 'fit')).toMatchObject({
      page: { width: 375 },
      scale: 1,
    });
    expect(frameLayout({ width: 1_600, height: 600 }, 'desktop', 'fit')).toMatchObject({
      page: { width: 1_600 },
      scale: 1,
    });
  });

  it('scales as asked, whether it fits or not', () => {
    expect(frameLayout(pane, 'tablet', '100').shown.width).toBe(768);
    expect(frameLayout(pane, 'tablet', '50')).toMatchObject({
      page: { width: 768, height: 1_200 },
      shown: { width: 384, height: 600 },
    });
  });

  it('has a size before the pane is measured', () => {
    expect(frameLayout({ width: 0, height: 0 }, 'desktop', 'fit').scale).toBe(1);
  });
});
