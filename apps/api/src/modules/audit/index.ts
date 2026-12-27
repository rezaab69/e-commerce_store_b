// The public interface of the audit module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { type AuditFilter, AuditTrail, type AuditView } from './application/audit-trail.ts';
export { AuditModule, AuditWorkerModule } from './audit.module.ts';
