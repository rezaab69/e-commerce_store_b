# The audit module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): reading the audit log ([security §12](../../../../../docs/architecture/07-security-and-compliance.md#12-audit-logging)). Entries are written elsewhere, by `runtime/audit`, in the transaction of the change they are about; nothing here changes one, and the database's roles may not.

| Concern                                   | Where                                    | Rule                                                                                                 |
| ----------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The two logs                              | `infrastructure/postgres-audit-trail.ts` | A store's own entries, and those of the platform about the store or its organization, merged by time |
| What merchants see of the platform's work | `application/audit-trail.ts`             | That it was the platform, when and what; not which of its people, nor their notes                    |
| Names                                     | `application/audit-trail.ts`             | Looked up when the log is read, through the identity module                                          |
| Export                                    | `AuditTrail.page`                        | The bulk module's `audit_export` reads the same pages                                                |
