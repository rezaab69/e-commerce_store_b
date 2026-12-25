// The public interface of the inventory module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { InventoryModule, InventoryWorkerModule } from './inventory.module.ts';
export { InventoryAvailability } from './application/availability.ts';
export { InventoryTransfer } from './application/inventory-transfer.ts';
export { InventoryReservations } from './application/reservations.ts';
export { LowStock } from './application/low-stock.ts';
export { LowStockProcessor } from './interface/low-stock.processor.ts';
export { LOW_STOCK_SCHEDULE } from './inventory.tokens.ts';
