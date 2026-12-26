// The order CSV (ORD-007; P6.7.2), documented in the bulk module's README: one row per item of an
// order. What belongs to the order as a whole is on its first row alone, so that adding a column up
// counts nothing twice; its number is on every one.
import { ORDER_CSV_COLUMNS } from '@sb/contracts';

import type { ExportedOrder } from '../../../orders/index.ts';
import { decimalOf, escapeCell } from '../../domain/csv-values.ts';

export const ORDER_COLUMNS = ORDER_CSV_COLUMNS;

type Address = ExportedOrder['order']['shippingAddress'];

const addressCells = (address: Address): string[] => [
  address === null ? '' : `${address.firstName} ${address.lastName}`.trim(),
  address?.company ?? '',
  address?.address1 ?? '',
  address?.address2 ?? '',
  address?.city ?? '',
  address?.regionCode ?? '',
  address?.postalCode ?? '',
  address?.countryCode ?? '',
];

export function orderRecords(whole: ExportedOrder, exponent: number): string[][] {
  const { discounts, lines, order, shipping } = whole;
  const decimal = (amount: number) => decimalOf(amount, exponent);
  const about = [
    order.placedAt.toISOString(),
    order.email,
    order.phone,
    order.status,
    order.financialStatus,
    order.fulfillmentStatus,
    order.currencyCode,
    decimal(order.amounts.subtotal),
    decimal(order.amounts.discountTotal),
    decimal(order.amounts.shippingTotal),
    decimal(order.amounts.taxTotal),
    decimal(order.amounts.total),
    decimal(order.refunded),
    discounts.map(({ code, title }) => code ?? title).join(', '),
    shipping?.title ?? '',
    order.payment?.name ?? '',
    ...addressCells(order.shippingAddress),
    ...addressCells(order.billingAddress ?? order.shippingAddress),
    order.note,
    order.tags.join(', '),
    order.cancelledAt?.toISOString() ?? '',
    String(order.test),
  ];
  return lines.map((line, index) =>
    [
      order.name,
      ...(index === 0 ? about : about.map(() => '')),
      line.title,
      line.variantTitle,
      line.sku ?? '',
      String(line.quantity),
      decimal(line.unitPrice),
      decimal(line.discount),
      decimal(line.tax),
      decimal(line.total),
      String(line.fulfilled),
      String(line.refunded),
    ].map(escapeCell),
  );
}
