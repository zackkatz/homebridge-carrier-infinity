import { VENTILATOR_SPEEDS } from './api/constants';

/**
 * Picks the ventilator level from the highest CO2 reading.
 *
 * Levels: 0 = off, 1-6 = low25, low50, low75, low100, med, high. Steps up at once; steps down only
 * after `confirmations` readings in a row at least `deadband` ppm below the
 * current step's threshold, so the speed doesn't flip back and forth near a
 * boundary.
 */
export interface VentilatorAutoStep {
  from: number;
  level: number;
}

// Three-speed systems: low from 400, medium from 600, high from 800.
export const DEFAULT_AUTO_STEPS_THREE: VentilatorAutoStep[] = [
  { from: 0, level: 0 },
  { from: 400, level: 1 },
  { from: 600, level: 2 },
  { from: 800, level: 3 },
];

/** A step as written in config: a ventilator speed name or 'off'. */
export interface VentilatorAutoStepConfig {
  from: number;
  speed: string;
}

// Six-speed systems: one step per 100 ppm from 400 (about outdoor air) to 900.
export const DEFAULT_AUTO_STEPS: VentilatorAutoStep[] = [
  { from: 0, level: 0 },
  { from: 400, level: 1 },
  { from: 500, level: 2 },
  { from: 600, level: 3 },
  { from: 700, level: 4 },
  { from: 800, level: 5 },
  { from: 900, level: 6 },
];

/**
 * Converts config steps ({from, speed}) to levels in the given speed set;
 * speeds the set doesn't have are dropped.
 */
export function autoStepsFromConfig(
  steps: VentilatorAutoStepConfig[] | undefined,
  speeds: string[] = VENTILATOR_SPEEDS,
): VentilatorAutoStep[] {
  const out: VentilatorAutoStep[] = [];
  for (const step of steps || []) {
    const level = step.speed === 'off' ? 0 : speeds.indexOf(step.speed) + 1;
    const known = step.speed === 'off' || level > 0;
    if (known && Number.isFinite(Number(step.from))) {
      out.push({ from: Number(step.from), level });
    }
  }
  return out;
}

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
