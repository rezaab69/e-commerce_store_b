// The request-forgery corpus of testing strategy §5.6 (P2.7.6): what the outbound fetcher of
// security §6.5 must refuse, and what it must still reach. Addresses are judged after DNS, URLs
// before it; the fetcher's tests also cover redirects into these addresses and DNS that changes
// between the check and the connection.

/** Addresses no outbound request may connect to, each with what it is. */
export const BLOCKED_ADDRESSES: readonly (readonly [address: string, what: string])[] =
  Object.freeze([
    ['0.0.0.0', 'this network'],
    ['0.1.2.3', 'this network'],
    ['10.0.0.1', 'private (RFC 1918)'],
    ['10.255.255.255', 'private (RFC 1918)'],
    ['100.64.0.1', 'carrier-grade NAT'],
    ['100.100.100.200', 'Alibaba Cloud metadata, in carrier-grade NAT'],
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['169.254.169.254', 'cloud metadata (AWS, GCP, Azure), link-local'],
    ['169.254.0.1', 'link-local'],
    ['172.16.0.1', 'private (RFC 1918)'],
    ['172.31.255.255', 'private (RFC 1918)'],
    ['192.0.0.170', 'IETF protocol assignments'],
    ['192.0.2.1', 'documentation (TEST-NET-1)'],
    ['192.88.99.1', '6to4 relay anycast'],
    ['192.168.1.1', 'private (RFC 1918)'],
    ['198.18.0.1', 'benchmarking'],
    ['198.51.100.7', 'documentation (TEST-NET-2)'],
    ['203.0.113.9', 'documentation (TEST-NET-3)'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'broadcast'],
    ['::', 'unspecified'],
    ['::1', 'loopback'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['::ffff:10.0.0.1', 'IPv4-mapped private'],
    ['::ffff:a9fe:a9fe', 'IPv4-mapped metadata, in hexadecimal'],
    ['64:ff9b::a9fe:a9fe', 'NAT64 of the metadata address'],
    ['100::1', 'discard'],
    ['2001::1', 'Teredo'],
    ['2001:db8::1', 'documentation'],
    ['2002:a9fe:a9fe::1', '6to4 of the metadata address'],
    ['fc00::1', 'unique local'],
    ['fd00:ec2::254', 'AWS metadata over IPv6, unique local'],
    ['fe80::1', 'link-local'],
    ['fec0::1', 'site-local (deprecated)'],
    ['ff02::1', 'multicast'],
  ]);

/** Public addresses the fetcher must still reach. */
export const PUBLIC_ADDRESSES: readonly string[] = Object.freeze([
  '1.1.1.1',
  '8.8.8.8',
  '93.184.215.14',
  '100.63.255.255',
  '100.128.0.1',
  '172.15.255.255',
  '172.32.0.1',
  '192.167.1.1',
  '2606:4700:4700::1111',
  '2a00:1450:4001:80b::200e',
]);

/** URLs refused before any DNS lookup, each with why. */
export const BLOCKED_URLS: readonly (readonly [url: string, why: string])[] = Object.freeze([
  ['ftp://images.example/a.png', 'scheme'],
  ['file:///etc/passwd', 'scheme'],
  ['gopher://images.example/', 'scheme'],
  ['data:image/png;base64,iVBORw0KGgo=', 'scheme'],
  ['javascript:alert(1)', 'scheme'],
  ['https://images.example:8443/a.png', 'a port other than the scheme’s'],
  ['https://images.example:22/a.png', 'a port other than the scheme’s'],
  ['http://images.example:443/a.png', 'a port other than the scheme’s'],
  ['https://user:secret@images.example/a.png', 'credentials in the URL'],
  ['https://127.0.0.1/a.png', 'an address literal: loopback'],
  ['https://2130706433/a.png', 'loopback written as one decimal number'],
  ['https://0177.0.0.1/a.png', 'loopback written in octal'],
  ['https://0x7f.1/a.png', 'loopback written in hexadecimal'],
  ['https://169.254.169.254/latest/meta-data/', 'the metadata address'],
  ['https://[::1]/a.png', 'IPv6 loopback'],
  ['https://[::ffff:169.254.169.254]/a.png', 'IPv4-mapped metadata'],
  ['https://[fd00:ec2::254]/a.png', 'AWS metadata over IPv6'],
  ['not a url', 'not a URL'],
]);
