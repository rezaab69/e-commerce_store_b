// `pnpm platform plans`: the plan catalog from a terminal (P7.1.1). A plan is published from a JSON
// file, the same that `plans show` prints, so that a price change is: show, edit, publish.
import type { NewPlanVersion, PlanCatalog, PlanRecord } from '../modules/billing/index.ts';

export interface PlansCommandDependencies {
  readonly plans: Pick<PlanCatalog, 'list' | 'publish' | 'setVisibility'>;
  readonly readFile: (path: string) => Promise<string>;
  readonly operator: string;
  readonly print: (line: string) => void;
}

const VISIBILITIES = ['public', 'hidden', 'legacy'] as const;

/** The part of a plan that a file sets. */
function documentOf(plan: PlanRecord): NewPlanVersion {
  const { code, name, priceMonthlyAmount, priceAnnualAmount, currencyCode, entitlements } = plan;
  return {
    code,
    name,
    priceMonthlyAmount,
    priceAnnualAmount,
    currencyCode,
    visibility: plan.visibility,
    entitlements,
  };
}

/** The file as a plan; the catalog checks the values, this only that they are there. */
function planOfFile(text: string): NewPlanVersion | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'The file is not JSON.';
  }
  if (typeof value !== 'object' || value === null) return 'The file is not a plan.';
  const fields = new Map<string, unknown>(Object.entries(value));
  const code = fields.get('code');
  const name = fields.get('name');
  const currencyCode = fields.get('currencyCode');
  const visibility = VISIBILITIES.find((each) => each === fields.get('visibility'));
  const priceMonthlyAmount = fields.get('priceMonthlyAmount');
  const priceAnnualAmount = fields.get('priceAnnualAmount');
  if (typeof code !== 'string' || typeof name !== 'string' || typeof currencyCode !== 'string') {
    return 'A plan needs code, name and currencyCode.';
  }
  if (typeof priceMonthlyAmount !== 'number' || typeof priceAnnualAmount !== 'number') {
    return 'A plan needs priceMonthlyAmount and priceAnnualAmount, in minor units.';
  }
  if (visibility === undefined) return `visibility is one of ${VISIBILITIES.join(', ')}.`;
  return {
    code,
    name,
    currencyCode,
    visibility,
    priceMonthlyAmount,
    priceAnnualAmount,
    entitlements: fields.get('entitlements'),
  };
}

/** The exit code, or `undefined` when the command is not understood. */
export async function plansCommand(
  [action, reference, ...rest]: readonly string[],
  { plans, readFile, operator, print }: PlansCommandDependencies,
): Promise<number | undefined> {
  const by = { staffId: null, operator };
  if (action === 'list' && reference === undefined) {
    for (const plan of await plans.list()) {
      print(
        `${plan.code} v${String(plan.version)}  ${plan.visibility}  ${plan.name}  ` +
          `${String(plan.priceMonthlyAmount)} a month, ${String(plan.priceAnnualAmount)} a year, ` +
          `${plan.currencyCode} (minor units)`,
      );
    }
    return 0;
  }
  if (action === 'show' && reference !== undefined && rest.length === 0) {
    // By code, the newest first.
    const plan = (await plans.list()).find(({ code }) => code === reference);
    if (plan === undefined) {
      print(`No plan has the code "${reference}".`);
      return 1;
    }
    print(JSON.stringify(documentOf(plan), null, 2));
    return 0;
  }
  if (action === 'publish' && reference !== undefined && rest.length === 0) {
    let text: string;
    try {
      text = await readFile(reference);
    } catch {
      print(`${reference} cannot be read.`);
      return 1;
    }
    const plan = planOfFile(text);
    if (typeof plan === 'string') {
      print(plan);
      return 2;
    }
    const published = await plans.publish(plan, by);
    if (!published.ok) {
      print(published.error.message);
      for (const issue of published.error.issues) print(`${issue.path}: ${issue.message}`);
      return 1;
    }
    const { code, version, visibility } = published.value;
    print(
      `${code} v${String(version)} is published, ${visibility}. Stores keep the version they have.`,
    );
    return 0;
  }
  if (action !== 'set-visibility' || reference === undefined || rest.length !== 2) return undefined;
  const visibility = VISIBILITIES.find((each) => each === rest[1]);
  if (visibility === undefined) {
    print(`Unknown visibility ${rest[1] ?? ''}: one of ${VISIBILITIES.join(', ')}.`);
    return 2;
  }
  const plan = (await plans.list()).find(
    ({ code, version }) => code === reference && String(version) === rest[0],
  );
  if (plan === undefined) {
    print(`There is no version ${rest[0] ?? ''} of "${reference}".`);
    return 1;
  }
  const changed = await plans.setVisibility(plan.id, visibility, by);
  print(
    changed.ok ? `${plan.code} v${String(plan.version)} is ${visibility}.` : changed.error.message,
  );
  return changed.ok ? 0 : 1;
}
