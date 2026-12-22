// The public interface of the tax module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { StoreTaxes } from './application/taxes.ts';
export { TaxModule } from './tax.module.ts';
