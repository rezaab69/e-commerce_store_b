// The public interface of the metafields module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { Metafields, type ShownMetafield } from './application/metafields.ts';
export { MetafieldsModule } from './metafields.module.ts';
