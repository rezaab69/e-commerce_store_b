/** The source of the current time. Code receives a clock instead of reading the system time. */
export interface Clock {
  /** The current instant, as a new `Date` on every call. */
  now(): Date;
}

/** The real system clock, for composition roots. */
export const systemClock: Clock = Object.freeze({
  now(): Date {
    // eslint-disable-next-line no-restricted-syntax -- the system clock is where the time is read
    return new Date();
  },
});

/** A clock that moves only when told to, for tests and simulations. */
export interface ManualClock extends Clock {
  /** Jumps to `instant`, which may be earlier than the current time. */
  set(instant: Date | string): void;
  /** Moves by `milliseconds`, which may be negative. */
  advance(milliseconds: number): void;
}

export function manualClock(start: Date | string): ManualClock {
  let current = toEpochMilliseconds(start);
  return {
    now: () => new Date(current),
    set: (instant) => {
      current = toEpochMilliseconds(instant);
    },
    advance: (milliseconds) => {
      if (!Number.isFinite(milliseconds)) {
        throw new RangeError(`Cannot move a clock by ${milliseconds} ms`);
      }
      current = toEpochMilliseconds(new Date(current + milliseconds));
    },
  };
}

function toEpochMilliseconds(instant: Date | string): number {
  const milliseconds = new Date(instant).getTime();
  if (Number.isNaN(milliseconds)) {
    throw new RangeError(`Invalid instant: ${String(instant)}`);
  }
  return milliseconds;
}
export const startedAt = Date.now();
