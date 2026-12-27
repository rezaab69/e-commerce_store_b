# Vulnerability disclosure policy

> **Status:** Baseline v1.0 · **Date:** 2026-12-27 · **Related:** [Security §15](../architecture/07-security-and-compliance.md) · [NFR-SEC-08](../product/03-non-functional-requirements.md) · [Incidents](../operations/incidents.md)

The first part is public: it is what `/.well-known/security.txt` on the platform's names leads to. The second is how we work with what arrives.

## For whoever found something

Write to the address in [`/.well-known/security.txt`](https://www.rfc-editor.org/rfc/rfc9116), in English or Persian. Tell us where it is, what somebody could do with it, and how to see it for ourselves.

**What we promise**

- An answer from a person within **3 working days**, and what we make of it within **10**.
- We tell you when it is corrected, and name you if you like.
- We take no legal steps against you, and support none, for research that keeps to what follows.

**What we ask**

- Use stores and accounts of your own. Everybody can make a store without paying.
- Stop at the proof. When you see data of somebody else, look no further, keep nothing, and tell us.
- No load tests, no spam, no tricking of our staff or of merchants, no access to buildings.
- Do not publish it before it is corrected, or before 90 days have passed, whichever is first. We tell you if we need longer, and why.

**What it covers:** the admin, the API, the storefronts under our own domain, and the checkout on any domain. **Not** a merchant's own text, pictures or scripts, a payment provider's pages, missing headers without a consequence, or versions of software without a way to use them.

We pay no rewards for now.

## For us

| Severity | Corrected within (NFR-SEC-08) | Such as |
| --- | --- | --- |
| Critical | 7 days, contained at once | Another store's data, money, an account without its password |
| High | 30 days | A script of an attacker's in the admin or a checkout |
| Medium | 90 days | Something that needs unlikely help from the victim |
| Low | With other work | |

1. Whoever reads the mailbox answers, opens a private security advisory in the repository, and names one person for it.
2. That person reproduces it, sets the severity, and looks at whether it was used: then it is also an [incident](../operations/incidents.md).
3. The correction carries a test that fails without it.
4. The finder is told. After the release the advisory says what was wrong, for whom it matters and since when.

The mailbox (`SECURITY_CONTACT`) is read every working day by at least two people. **Open:** the names, before launch.
