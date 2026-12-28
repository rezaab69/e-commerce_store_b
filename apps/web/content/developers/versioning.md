# Versions and changes

What we change without asking, and how you hear of what will go.

The version is in the address: `/admin/v1`. Within a version we only add. Your program must accept:

- new operations, and new fields in answers,
- new values where a field has one of several, such as a status or an error code,
- new optional fields and parameters in requests.

A change that would break programs gets a new version, and both run side by side.

## When an operation will go

We may replace an operation within a version. The old one is then deprecated: it works for at least 12 more months, and we say so in three places.

- The [changelog](changelog) and the reference name it, the day it ends and what replaces it.
- Every answer of the operation carries two headers.
- **Settings → API tokens → Usage** in the admin warns the store when one of its tokens still calls it.

```http
Deprecation: @1796083200
Sunset: Wed, 01 Dec 2027 00:00:00 GMT
```

`Deprecation` is when it was deprecated, in seconds since 1970. `Sunset` is when it stops working. Write a line to your log when an answer has them; the [SDK](sdk) does that for you.
