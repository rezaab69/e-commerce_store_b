// The public interface of the bulk module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { BulkModule, BulkWorkerModule } from './bulk.module.ts';
export {
  BulkCleanupProcessor,
  BulkCleanupScheduleProcessor,
  BulkRunProcessor,
} from './interface/bulk-jobs.processor.ts';
export {
  type ArchivedPage,
  type ArchivedTables,
  StoreArchive,
} from './application/archived-tables.ts';
