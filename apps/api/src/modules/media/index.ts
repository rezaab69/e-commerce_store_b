// The public interface of the media module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export {
  MediaCleanupProcessor,
  MediaCleanupScheduleProcessor,
  MediaInspectionProcessor,
} from './interface/media-jobs.processor.ts';
export { type ImageRefusal, type ImportedImage, MediaImports } from './application/imports.ts';
export { MediaAccess, type MediaFile } from './application/media-access.ts';
export type { MediaView } from './application/views.ts';
export { storefrontImageOf } from './interface/storefront-image.ts';
export { type MediaReferenceCounter, MediaReferenceRegistry } from './application/references.ts';
export { MediaModule, MediaWorkerModule } from './media.module.ts';
