// Shipping zones and rates in the Admin API (P4-WP4; API design §10.2; FUL-001, commerce flows §11).
// A zone is where the store ships: countries, or some of a country's regions, each country in one
// zone at most. A rate of a zone is flat, or applies to a range of the goods' value or weight. What
// a cart is offered is resolved for the checkout, not here.
import { z } from 'zod';

import { AMOUNT_MAX, Price, WEIGHT_GRAMS_MAX } from './catalog.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Shipping'];

export const ShippingZoneId = typeIdSchema('shippingZone');
export const ShippingRateId = typeIdSchema('shippingRate');

export const SHIPPING_ZONES_MAX = 50;
/** The most rates of one zone. */
export const SHIPPING_RATES_MAX = 50;
export const SHIPPING_NAME_MAX_LENGTH = 100;
export const SHIPPING_RATE_KINDS = ['flat', 'price_based', 'weight_based'] as const;

const name = z.string().trim().min(1).max(SHIPPING_NAME_MAX_LENGTH);

const ZoneCountry = z
  .object({
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .meta({ description: 'ISO 3166-1 alpha-2.' }),
    regionCodes: z
      .array(z.string().min(1).max(100))
      .max(200)
      .default([])
      .meta({
        description:
          'The regions shipped to, by the part after the country in their ISO 3166-2 code; empty ' +
          'for the whole country.',
      }),
  })
  .meta({ id: 'ShippingZoneCountry' });

const countries = z.array(ZoneCountry).min(1).max(300);

const bound = z.int().min(0).max(Math.max(AMOUNT_MAX, WEIGHT_GRAMS_MAX));

const rateFields = {
  name: name.meta({ description: 'What the shopper chooses, such as `Standard`.' }),
  kind: z.enum(SHIPPING_RATE_KINDS).meta({
    description:
      '`price_based` depends on the value of the goods after discounts, `weight_based` on the ' +
      'weight of those that ship. A free rate from some value on is a `price_based` one of 0.',
  }),
  price: Price,
  minValue: bound.nullable().meta({
    description:
      'The rate applies from this value on: minor units of the store’s currency, or grams. ' +
      '`null` on a flat rate; 0 when left out on another.',
  }),
  maxValue: bound.nullable().meta({
    description: 'The rate applies below this value; `null` without a limit, and on a flat rate.',
  }),
  deliveryEstimate: z.string().trim().max(SHIPPING_NAME_MAX_LENGTH).meta({
    description: 'As the shopper reads it, such as `2–4 working days`; empty when not given.',
  }),
  isActive: z.boolean().meta({ description: 'Only active rates are offered.' }),
};

export const ShippingRate = z
  .object({ id: ShippingRateId, zoneId: ShippingZoneId, ...rateFields })
  .meta({ id: 'ShippingRate' });

export const ShippingZone = z
  .object({
    id: ShippingZoneId,
    name,
    countries: z.array(ZoneCountry),
    rates: z.array(ShippingRate).meta({ description: 'The cheapest first.' }),
  })
  .meta({ id: 'ShippingZone' });

const ZONES = '/admin/v1/stores/{storeId}/shipping/zones';
const ZONE = `${ZONES}/{shippingZoneId}`;
const RATE = '/admin/v1/stores/{storeId}/shipping/rates/{shippingRateId}';
const storeParams = z.object({ storeId: StoreId });
const zoneParams = z.object({ storeId: StoreId, shippingZoneId: ShippingZoneId });
const rateParams = z.object({ storeId: StoreId, shippingRateId: ShippingRateId });
const refusals = { 401: Problem, 403: Problem, 404: Problem };
const changeRefusals = { ...refusals, 409: Problem, 422: Problem };

export const listShippingZones = defineRoute({
  operationId: 'listShippingZones',
  surface: 'admin',
  method: 'GET',
  path: ZONES,
  summary: 'List the shipping zones with their rates',
  tags,
  permission: 'settings:read',
  params: storeParams,
  query: z.object(pageQuery),
  responses: { 200: listOf(ShippingZone), ...refusals },
});

export const createShippingZone = defineRoute({
  operationId: 'createShippingZone',
  surface: 'admin',
  method: 'POST',
  path: ZONES,
  summary: 'Create a shipping zone',
  description:
    `409 when a country is in another zone already, or the store has ${String(SHIPPING_ZONES_MAX)} ` +
    'zones.',
  tags,
  permission: 'settings:write',
  audit: 'shipping_zone.created',
  params: storeParams,
  body: z.object({ name, countries }).meta({ id: 'CreateShippingZoneBody' }),
  responses: { 201: ShippingZone, ...changeRefusals },
});

export const getShippingZone = defineRoute({
  operationId: 'getShippingZone',
  surface: 'admin',
  method: 'GET',
  path: ZONE,
  summary: 'Get a shipping zone with its rates',
  tags,
  permission: 'settings:read',
  params: zoneParams,
  responses: { 200: ShippingZone, ...refusals },
});

export const updateShippingZone = defineRoute({
  operationId: 'updateShippingZone',
  surface: 'admin',
  method: 'PATCH',
  path: ZONE,
  summary: 'Update a shipping zone',
  description: '`countries` replaces them all. 409 when one is in another zone already.',
  tags,
  permission: 'settings:write',
  audit: 'shipping_zone.updated',
  params: zoneParams,
  body: z.object({ name, countries }).partial().meta({ id: 'UpdateShippingZoneBody' }),
  responses: { 200: ShippingZone, ...changeRefusals },
});

export const deleteShippingZone = defineRoute({
  operationId: 'deleteShippingZone',
  surface: 'admin',
  method: 'DELETE',
  path: ZONE,
  summary: 'Delete a shipping zone with its rates',
  tags,
  permission: 'settings:write',
  audit: 'shipping_zone.deleted',
  params: zoneParams,
  responses: { 204: null, ...refusals },
});

export const listShippingRates = defineRoute({
  operationId: 'listShippingRates',
  surface: 'admin',
  method: 'GET',
  path: `${ZONE}/rates`,
  summary: 'List the rates of a zone, the cheapest first',
  description: `All of them: a zone has at most ${String(SHIPPING_RATES_MAX)}.`,
  tags,
  permission: 'settings:read',
  params: zoneParams,
  responses: { 200: z.object({ data: z.array(ShippingRate) }), ...refusals },
});

export const createShippingRate = defineRoute({
  operationId: 'createShippingRate',
  surface: 'admin',
  method: 'POST',
  path: `${ZONE}/rates`,
  summary: 'Add a rate to a zone',
  tags,
  permission: 'settings:write',
  audit: 'shipping_rate.created',
  params: zoneParams,
  body: z
    .object({
      ...rateFields,
      minValue: rateFields.minValue.default(null),
      maxValue: rateFields.maxValue.default(null),
      deliveryEstimate: rateFields.deliveryEstimate.default(''),
      isActive: rateFields.isActive.default(true),
    })
    .meta({ id: 'CreateShippingRateBody' }),
  responses: { 201: ShippingRate, ...changeRefusals },
});

export const updateShippingRate = defineRoute({
  operationId: 'updateShippingRate',
  surface: 'admin',
  method: 'PATCH',
  path: RATE,
  summary: 'Update a shipping rate',
  tags,
  permission: 'settings:write',
  audit: 'shipping_rate.updated',
  params: rateParams,
  body: z.object(rateFields).partial().meta({ id: 'UpdateShippingRateBody' }),
  responses: { 200: ShippingRate, ...refusals, 422: Problem },
});

export const deleteShippingRate = defineRoute({
  operationId: 'deleteShippingRate',
  surface: 'admin',
  method: 'DELETE',
  path: RATE,
  summary: 'Delete a shipping rate',
  tags,
  permission: 'settings:write',
  audit: 'shipping_rate.deleted',
  params: rateParams,
  responses: { 204: null, ...refusals },
});

export const DeliveryOptionId = typeIdSchema('deliveryOption');
export const DELIVERY_OPTIONS_MAX = 50;
export const DELIVERY_OPTION_KINDS = ['pickup', 'local_delivery'] as const;
export const DELIVERY_INSTRUCTIONS_MAX_LENGTH = 1_000;

const place = z.string().trim().min(1).max(100);

const optionFields = {
  name: name.meta({ description: 'What the shopper chooses, such as `Collect in store`.' }),
  price: Price,
  instructions: z
    .string()
    .trim()
    .max(DELIVERY_INSTRUCTIONS_MAX_LENGTH)
    .meta({
      description:
        'Plain text: where and when to collect, or when it is brought. In the checkout, on the ' +
        'order and in its emails.',
    }),
  countryCode: z.union([z.literal(''), z.string().regex(/^[A-Z]{2}$/)]).meta({
    description: 'Of a delivery’s area; empty for a pickup, which is offered everywhere.',
  }),
  regionCode: z.string().max(100).meta({ description: 'Empty for the whole country.' }),
  cities: z.array(place).max(200).meta({ description: 'Empty for every city of the area.' }),
  postalPrefixes: z.array(place).max(500).meta({
    description: 'What the postal codes of the area begin with; empty for all.',
  }),
  minOrderAmount: z.int().min(0).max(AMOUNT_MAX).meta({
    description: 'Offered for goods worth this much after discounts, in minor units.',
  }),
  isActive: z.boolean(),
};

export const DeliveryOption = z
  .object({ id: DeliveryOptionId, kind: z.enum(DELIVERY_OPTION_KINDS), ...optionFields })
  .meta({ id: 'DeliveryOption', description: 'A way to get an order without a parcel (FUL-004).' });

const OPTIONS = '/admin/v1/stores/{storeId}/shipping/delivery-options';
const OPTION = `${OPTIONS}/{deliveryOptionId}`;
const optionParams = z.object({ storeId: StoreId, deliveryOptionId: DeliveryOptionId });

export const listDeliveryOptions = defineRoute({
  operationId: 'listDeliveryOptions',
  surface: 'admin',
  method: 'GET',
  path: OPTIONS,
  summary: 'List the places of pickup and the areas of local delivery',
  description: `All of them: a store has at most ${String(DELIVERY_OPTIONS_MAX)}.`,
  tags,
  permission: 'settings:read',
  params: storeParams,
  responses: { 200: z.object({ data: z.array(DeliveryOption) }), ...refusals },
});

export const createDeliveryOption = defineRoute({
  operationId: 'createDeliveryOption',
  surface: 'admin',
  method: 'POST',
  path: OPTIONS,
  summary: 'Offer pickup or local delivery',
  tags,
  permission: 'settings:write',
  audit: 'delivery_option.created',
  params: storeParams,
  body: z
    .object({
      kind: z.enum(DELIVERY_OPTION_KINDS),
      ...optionFields,
      instructions: optionFields.instructions.default(''),
      countryCode: optionFields.countryCode.default(''),
      regionCode: optionFields.regionCode.default(''),
      cities: optionFields.cities.default([]),
      postalPrefixes: optionFields.postalPrefixes.default([]),
      minOrderAmount: optionFields.minOrderAmount.default(0),
      isActive: optionFields.isActive.default(true),
    })
    .meta({ id: 'CreateDeliveryOptionBody' }),
  responses: { 201: DeliveryOption, ...changeRefusals },
});

export const updateDeliveryOption = defineRoute({
  operationId: 'updateDeliveryOption',
  surface: 'admin',
  method: 'PATCH',
  path: OPTION,
  summary: 'Change a place of pickup or an area of local delivery',
  tags,
  permission: 'settings:write',
  audit: 'delivery_option.updated',
  params: optionParams,
  body: z.object(optionFields).partial().meta({ id: 'UpdateDeliveryOptionBody' }),
  responses: { 200: DeliveryOption, ...refusals, 422: Problem },
});

export const deleteDeliveryOption = defineRoute({
  operationId: 'deleteDeliveryOption',
  surface: 'admin',
  method: 'DELETE',
  path: OPTION,
  summary: 'Delete a place of pickup or an area of local delivery',
  tags,
  permission: 'settings:write',
  audit: 'delivery_option.deleted',
  params: optionParams,
  responses: { 204: null, ...refusals },
});

export const SHIPPING_ROUTES = Object.freeze([
  listShippingZones,
  createShippingZone,
  getShippingZone,
  updateShippingZone,
  deleteShippingZone,
  listShippingRates,
  createShippingRate,
  updateShippingRate,
  deleteShippingRate,
  listDeliveryOptions,
  createDeliveryOption,
  updateDeliveryOption,
  deleteDeliveryOption,
] as const);
