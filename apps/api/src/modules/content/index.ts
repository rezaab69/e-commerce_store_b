// The public interface of the content module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { ContentModule, ContentWorkerModule } from './content.module.ts';
export { type ContactMessage, ContactMessages } from './application/contact.ts';
export { ShownMenus } from './application/menus.ts';
export { MovedAddresses, RedirectUseCases } from './application/redirects.ts';
export { type ShownArticle, ShownContent } from './application/shown-content.ts';
export type { BlogRecord as ShownBlog } from './application/pages.ts';
export { ShownPolicies } from './application/policies.ts';
export type { MenuRecord as ShownMenu } from './application/ports.ts';
export type { StoredMenuItem as ShownMenuItem } from './domain/menus.ts';
