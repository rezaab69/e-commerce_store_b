// Sample products and collections in the Admin API (API design §10.1; P5.9.2): added to a new store
// in one call and removed in another, which leaves everything the merchant made.
import { z } from 'zod';

import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Stores'];
const params = z.object({ storeId: StoreId });
const path = '/admin/v1/stores/{storeId}/sample-data';
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const SampleData = z
  .object({ products: z.int().nonnegative(), collections: z.int().nonnegative() })
  .meta({ id: 'SampleData', description: 'How many sample products and collections there are.' });

export const getSampleData = defineRoute({
  operationId: 'getSampleData',
  surface: 'admin',
  method: 'GET',
  path,
  summary: 'Get how much sample data the store has',
  tags,
  permission: 'products:read',
  params,
  responses: { 200: SampleData, ...refusals },
});

export const addSampleData = defineRoute({
  operationId: 'addSampleData',
  surface: 'admin',
  method: 'POST',
  path,
  summary: 'Add sample products and collections',
  description: 'In the store’s language and currency. 409 while the store has some.',
  tags,
  permission: 'products:write',
  audit: 'sample_data.added',
  params,
  responses: { 201: SampleData, ...refusals, 409: Problem },
});

export const removeSampleData = defineRoute({
  operationId: 'removeSampleData',
  surface: 'admin',
  method: 'DELETE',
  path,
  summary: 'Remove the sample products and collections',
  description: 'Those that are left, changed or not, and nothing else.',
  tags,
  permission: 'products:delete',
  audit: 'sample_data.removed',
  params,
  responses: { 204: null, ...refusals },
});

export const SAMPLE_DATA_ROUTES = Object.freeze([
  getSampleData,
  addSampleData,
  removeSampleData,
] as const);
