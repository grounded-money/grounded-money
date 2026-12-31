import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoalChart } from './charts';

describe('GoalChart', () => {
  it('positions saved progress by date across the full goal range', () => {
    const markup = renderToStaticMarkup(
      <GoalChart
        startDate="2026-12-01"
        targetDate="2028-12-01"
        target={100_000}
        points={[
          { date: '2026-12-01', saved: 0 },
          { date: '2027-01-01', saved: 1_000 },
          { date: '2027-01-31', saved: 2_000 },
          { date: '2029-01-01', saved: 50_000 },
        ]}
      />,
    );
    const savedLine = markup.match(
      /<polyline points="([^"]*)" fill="none" stroke="var\(--accent\)"/,
    )?.[1];
    const savedArea = markup.match(
      /<polygon points="([^"]*)" fill="var\(--accent\)"/,
    )?.[1];

    expect(savedLine).toBeDefined();
    expect(savedArea).toBeDefined();
    if (!savedLine) throw new Error('Saved progress line was not rendered');
    if (!savedArea) throw new Error('Saved progress area was not rendered');
    const points = savedLine
      .split(' ')
      .map((point) => Number(point.split(',')[0]));
    const areaPoints = savedArea
      .split(' ')
      .map((point) => Number(point.split(',')[0]));
    expect(points[0]).toBe(48);
    expect(points[1]).toBeCloseTo(60.9, 0);
    expect(points[2]).toBeCloseTo(73.4, 0);
    expect(points[2]).toBeLessThan(100);
    expect(areaPoints[0]).toBe(48);
    expect(areaPoints[2]).toBeCloseTo(73.4, 0);
  });
});
