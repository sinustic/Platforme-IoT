import { nextDelayMs, sign, verify } from './signature.js';
import { checkUrlSyntax, isPrivateAddress } from './webhook-url.js';

describe('signature des webhooks', () => {
  it('signe horodatage et corps, et vérifie sans fuite de temps', () => {
    const sig = sign('whsec_test', 1765100000, '{"a":1}');
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verify('whsec_test', 1765100000, '{"a":1}', `sha256=${sig}`)).toBe(
      true,
    );
    expect(verify('whsec_test', 1765100001, '{"a":1}', `sha256=${sig}`)).toBe(
      false,
    );
    expect(verify('autre', 1765100000, '{"a":1}', `sha256=${sig}`)).toBe(false);
    expect(verify('whsec_test', 1765100000, '{"a":1}', 'sha256=court')).toBe(
      false,
    );
  });

  it('espace les reprises puis abandonne après 6 tentatives', () => {
    expect(nextDelayMs(1)).toBe(30_000);
    expect(nextDelayMs(5)).toBe(6 * 3600_000);
    expect(nextDelayMs(6)).toBeNull();
  });
});

describe('adresses des webhooks', () => {
  const prod = { allowHttp: false, allowPrivate: false };
  it('exige https en production et refuse les identifiants', () => {
    expect(checkUrlSyntax('https://client.bj/hook', prod)).toBeNull();
    expect(checkUrlSyntax('http://client.bj/hook', prod)).toMatch(/https/);
    expect(
      checkUrlSyntax('http://client.bj/hook', { ...prod, allowHttp: true }),
    ).toBeNull();
    expect(checkUrlSyntax('ftp://client.bj', prod)).toMatch(/http/);
    expect(checkUrlSyntax('https://u:p@client.bj', prod)).toMatch(
      /identifiants/,
    );
    expect(checkUrlSyntax('pas une url', prod)).toMatch(/invalide/);
  });

  it('reconnaît les adresses internes', () => {
    for (const a of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.5',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ])
      expect(isPrivateAddress(a)).toBe(true);
    for (const a of ['41.138.89.10', '8.8.8.8', '2a00:1450:4007::200e'])
      expect(isPrivateAddress(a)).toBe(false);
  });
});
