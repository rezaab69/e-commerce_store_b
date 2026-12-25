// The conditions of a segment (CUS-004) as SQL over `tenant.customers`: the one place that decides
// who is in a segment. A condition is never null, so that `any` and `not` mean what they say.
import { customerAddresses, customers } from '@sb/db';
import { and, eq, gte, lt, lte, ne, or, type SQL, sql } from 'drizzle-orm';

import { daysBefore, type SegmentCondition, type SegmentFilter } from '../domain/segment.ts';

/** Every condition is a value, whatever is missing: nothing compares with a missing order. */
const orFalse = (condition: SQL): SQL => sql`coalesce(${condition}, false)`;
const not = (condition: SQL): SQL => sql`not ${condition}`;

export function hasTag(tag: string): SQL {
  return sql`exists (select 1 from unnest(${customers.tags}) as tag where lower(tag) = lower(${tag}))`;
}

function isIn(location: string): SQL {
  const [country = '', region] = location.split('-');
  return sql`exists (select 1 from ${customerAddresses} where ${and(
    eq(customerAddresses.storeId, customers.storeId),
    eq(customerAddresses.customerId, customers.id),
    eq(customerAddresses.isDefault, true),
    eq(customerAddresses.countryCode, country),
    region === undefined ? undefined : eq(customerAddresses.regionCode, region),
  )})`;
}

function conditionSql(condition: SegmentCondition, now: Date): SQL {
  const { field } = condition;
  switch (field) {
    case 'totalSpent': {
      const compare = condition.relation === 'at_least' ? gte : lte;
      return compare(customers.totalSpentAmount, condition.value);
    }
    case 'ordersCount': {
      const compare = { at_least: gte, at_most: lte, equals: eq }[condition.relation];
      return compare(customers.ordersCount, condition.value);
    }
    case 'lastOrder':
    case 'joined': {
      const column = field === 'lastOrder' ? customers.lastOrderAt : customers.createdAt;
      const since = daysBefore(now, condition.value);
      return orFalse(condition.relation === 'within_days' ? gte(column, since) : lt(column, since));
    }
    case 'location':
      return condition.relation === 'is' ? isIn(condition.value) : not(isIn(condition.value));
    case 'tag':
      return condition.relation === 'has' ? hasTag(condition.value) : not(hasTag(condition.value));
    case 'marketing':
      return eq(customers.acceptsEmailMarketing, condition.value === 'subscribed');
    case 'account':
      return condition.relation === 'is'
        ? eq(customers.state, condition.value)
        : ne(customers.state, condition.value);
  }
}

export function segmentSql({ match, conditions }: SegmentFilter, now: Date): SQL | undefined {
  const parts = conditions.map((condition) => conditionSql(condition, now));
  return match === 'all' ? and(...parts) : or(...parts);
}
