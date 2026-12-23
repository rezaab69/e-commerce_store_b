// The public interface of the content module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { ContentModule } from './content.module.ts';
export { ShownMenus } from './application/menus.ts';
export { ShownPolicies } from './application/policies.ts';
export type { MenuRecord as ShownMenu } from './application/ports.ts';
export type { StoredMenuItem as ShownMenuItem } from './domain/menus.ts';
