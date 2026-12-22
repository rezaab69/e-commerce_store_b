// Tax rates in the Admin API (P4-WP4; API design §10.2; TAX-002, commerce flows §10): what a store
// charges by destination. A country's own rates and those of the destination's region are charged
// together, each on the price without tax. Whether prices contain their tax is a setting:
// `/settings/taxes`.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Taxes'];

export const TaxRateId = typeIdSchema('taxRate');

export const TAX_RATES_MAX = 500;
export const TAX_NAME_MAX_LENGTH = 60;

const fields = {
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .meta({ description: 'ISO 3166-1 alpha-2.' }),
  regionCode: z
    .string()
    .max(100)
    .meta({
      description:
        'The region it is charged in, by the part after the country in its ISO 3166-2 code; empty ' +
        'for the whole country. A region’s rates are added to the country’s.',
    }),
  name: z.string().trim().min(1).max(TAX_NAME_MAX_LENGTH).meta({
    description: 'What a receipt calls it, such as `VAT`. Once per country and region.',
  }),
  rate: z
    .string()
    .regex(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, { error: 'Use a rate from 0% to 100%.' })
    .meta({ description: 'A decimal fraction, `0.2` for 20%.', examples: ['0.2'] }),
};

export const TaxRate = z.object({ id: TaxRateId, ...fields }).meta({ id: 'TaxRate' });

const RATES = '/admin/v1/stores/{storeId}/taxes/rates';
const storeParams = z.object({ storeId: StoreId });
const rateParams = z.object({ storeId: StoreId, taxRateId: TaxRateId });
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listTaxRates = defineRoute({
  operationId: 'listTaxRates',
  surface: 'admin',
  method: 'GET',
  path: RATES,
  summary: 'List the tax rates by country, region and name',
  tags,
  permission: 'settings:read',
  params: storeParams,
  query: z.object(pageQuery),
  responses: { 200: listOf(TaxRate), ...refusals },
});

export const createTaxRate = defineRoute({
  operationId: 'createTaxRate',
  surface: 'admin',
  method: 'POST',
  path: RATES,
  summary: 'Add a tax rate',
  description:
    '409 when the country and region have a rate of this name, or the store has ' +
    `${String(TAX_RATES_MAX)} rates.`,
  tags,
  permission: 'settings:write',
  audit: 'tax_rate.created',
  params: storeParams,
  body: z
    .object({ ...fields, regionCode: fields.regionCode.default('') })
    .meta({ id: 'CreateTaxRateBody' }),
  responses: { 201: TaxRate, ...refusals, 409: Problem, 422: Problem },
});

export const updateTaxRate = defineRoute({
  operationId: 'updateTaxRate',
  surface: 'admin',
  method: 'PATCH',
  path: `${RATES}/{taxRateId}`,
  summary: 'Update a tax rate',
  tags,
  permission: 'settings:write',
  audit: 'tax_rate.updated',
  params: rateParams,
  body: z.object(fields).partial().meta({ id: 'UpdateTaxRateBody' }),
  responses: { 200: TaxRate, ...refusals, 409: Problem, 422: Problem },
});

export const deleteTaxRate = defineRoute({
  operationId: 'deleteTaxRate',
  surface: 'admin',
  method: 'DELETE',
  path: `${RATES}/{taxRateId}`,
  summary: 'Delete a tax rate',
  tags,
  permission: 'settings:write',
  audit: 'tax_rate.deleted',
  params: rateParams,
  responses: { 204: null, ...refusals },
});

export const TAX_ROUTES = Object.freeze([
  listTaxRates,
  createTaxRate,
  updateTaxRate,
  deleteTaxRate,
] as const);
