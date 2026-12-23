// The public interface of the discounts module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CartDiscounts, DiscountRedemptions, type EvaluatedCode } from './application/redeeming.ts';
export { DiscountsModule, DiscountsWorkerModule } from './discounts.module.ts';
export type { Basket, DiscountRefusal } from './domain/discount.ts';
