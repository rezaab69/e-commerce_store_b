// Feature flags (PLT-005; system architecture §14): switches for unfinished work that platform
// staff turn on for some stores, a share of stores or platform staff, without a release. A flag
// that is disabled is off for everyone, which makes it a kill switch; an enabled flag without
// rules is on for everyone; otherwise it is on wherever one of its audiences matches.
import type { Uuid } from '@sb/core';

/** Who a flag is on for, besides everyone. Any one that matches turns it on. */
export interface FlagRules {
  /** These stores. */
  readonly stores?: readonly Uuid[];
  /** This share of stores, 0–100, the same stores for as long as the share does not shrink. */
  readonly percentage?: number;
  /** Platform staff, in any store or none. */
  readonly staff?: boolean;
}

export interface FlagDefinition {
  readonly key: string;
  readonly enabled: boolean;
  /** Null: on for everyone while enabled. */
  readonly rules: FlagRules | null;
}

/** What a flag is evaluated for: the store, when there is one, and whether a staff member asks. */
export interface FlagSubject {
  readonly storeId?: Uuid;
  readonly staff: boolean;
}

/** OpenFeature's standard reasons, for the evaluations that can happen here. */
type FlagReason = 'DISABLED' | 'STATIC' | 'TARGETING_MATCH' | 'SPLIT' | 'DEFAULT';

export interface FlagDecision {
  readonly value: boolean;
  readonly reason: FlagReason;
}

export function evaluateFlag(flag: FlagDefinition, subject: FlagSubject): FlagDecision {
  if (!flag.enabled) return { value: false, reason: 'DISABLED' };
  const { rules } = flag;
  if (rules === null) return { value: true, reason: 'STATIC' };
  const { storeId } = subject;
  if (rules.staff === true && subject.staff) return { value: true, reason: 'TARGETING_MATCH' };
  if (storeId !== undefined && rules.stores?.includes(storeId) === true) {
    return { value: true, reason: 'TARGETING_MATCH' };
  }
  if (
    storeId !== undefined &&
    rules.percentage !== undefined &&
    percentageBucket(flag.key, storeId) < rules.percentage * 100
  ) {
    return { value: true, reason: 'SPLIT' };
  }
  return { value: false, reason: 'DEFAULT' };
}

/**
 * The store's bucket for the flag, 0–9999: a share of `p` percent is the buckets below `p × 100`,
 * so raising the share only adds stores. The flag's key is part of the hash, so different flags
 * reach different stores first.
 */
export function percentageBucket(flagKey: string, storeId: Uuid): number {
  return mix(fnv1a(`${flagKey}:${storeId}`)) % 10_000;
}

/** 32-bit FNV-1a. */
function fnv1a(text: string): number {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return hash >>> 0;
}

/** MurmurHash3's finalizer: spreads inputs that differ in a few characters across the range. */
function mix(value: number): number {
  let hash = value;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85_eb_ca_6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2_b2_ae_35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}
