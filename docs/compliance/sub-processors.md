# Sub-processors

Who receives personal data from the platform to run it (DAT-003). The platform runs its own database, storage, search, cache, edge and monitoring, on rented servers, so the list is short. It is updated here, and merchants are told, before a new one is used.

| Who | For | What they receive | Where |
| --- | --- | --- | --- |
| The hosting provider of the servers | Servers and disks | Everything, on disks they run | **To be named with decision D3's contract** |
| The email relay (`SMTP_URL`) | Sending email | Addresses and the text of emails | **To be named before launch** (decision D8: any relay) |
| Zarinpal | Merchants' payments for their plan | The merchant's email and the amount | Iran |

**Not sub-processors.** The payment providers, carriers and advertising services that a merchant turns on receive data on the merchant's instruction and under the merchant's own agreement with them. A provider of sign-in (`OIDC_*`) is chosen by the person who signs in.
