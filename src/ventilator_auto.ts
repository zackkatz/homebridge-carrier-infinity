/**
 * Picks the ventilator level from the highest CO2 reading.
 *
 * Levels: 0 = off, 25/50/75/100 = speed. Steps up at once; steps down only
 * after `confirmations` readings in a row at least `deadband` ppm below the
 * current step's threshold, so the speed doesn't flip back and forth near a
 * boundary.
 */
export interface VentilatorAutoStep {
  from: number;
  level: number;
}

export const DEFAULT_AUTO_STEPS: VentilatorAutoStep[] = [
  { from: 0, level: 0 },
  { from: 400, level: 25 },
  { from: 600, level: 50 },
  { from: 750, level: 75 },
  { from: 900, level: 100 },
];

export function autoLevelFor(co2: number, steps: VentilatorAutoStep[]): number {
  let level = steps[0].level;
  for (const step of steps) {
    if (co2 >= step.from) {
      level = step.level;
    }
  }
  return level;
}

export class VentilatorAutoController {
  private readonly steps: VentilatorAutoStep[];
  private lowCount = 0;

  constructor(
    steps: VentilatorAutoStep[] = DEFAULT_AUTO_STEPS,
    private readonly deadband = 50,
    private readonly confirmations = 2,
  ) {
    this.steps = [...(steps.length ? steps : DEFAULT_AUTO_STEPS)].sort((a, b) => a.from - b.from);
  }

  /** current: level now in effect. Returns the level to use. */
  decide(co2: number, current: number): number {
    const target = autoLevelFor(co2, this.steps);
    if (target >= current) {
      this.lowCount = 0;
      return target;
    }
    const step = this.steps.find(s => s.level === current);
    const threshold = step ? step.from : 0;
    if (co2 > threshold - this.deadband) {
      this.lowCount = 0;
      return current;
    }
    this.lowCount += 1;
    if (this.lowCount < this.confirmations) {
      return current;
    }
    this.lowCount = 0;
    return target;
  }

  reset(): void {
    this.lowCount = 0;
  }
}
