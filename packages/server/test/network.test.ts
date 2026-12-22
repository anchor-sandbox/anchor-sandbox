import { describe, expect, it } from 'vitest';
import { Networks } from '@stellar/stellar-sdk';
import { PublicNetworkRefused, assertTestnet, loadConfig } from '../src/index.ts';
import { isPrivateAddress, safeFetch } from '../src/net.ts';

describe('testnet only', () => {
  it('refuses the public network with no way to override', () => {
    expect(() => assertTestnet(Networks.PUBLIC)).toThrow(PublicNetworkRefused);
    expect(() => loadConfig({ networkPassphrase: Networks.PUBLIC })).toThrow(/testnet only/);
    expect(() =>
      loadConfig({}, { ANCHOR_SANDBOX_NETWORK_PASSPHRASE: Networks.PUBLIC } as NodeJS.ProcessEnv),
    ).toThrow(/testnet only/);
    expect(() =>
      loadConfig({ networkPassphrase: 'Test SDF Future Network ; October 2022' }),
    ).toThrow(/testnet only/);
    expect(loadConfig({}, {} as NodeJS.ProcessEnv).networkPassphrase).toBe(Networks.TESTNET);
  });

  it('requires HTTPS and a stable JWT secret for the hosted demo', () => {
    expect(() => loadConfig({ hosted: true, publicUrl: 'http://demo.example' })).toThrow(/HTTPS/);
    expect(() =>
      loadConfig({ hosted: true, publicUrl: 'https://demo.example' }, {} as NodeJS.ProcessEnv),
    ).toThrow(/JWT_SECRET/);
    expect(
      loadConfig({ hosted: true, publicUrl: 'https://demo.example', jwtSecret: 'x'.repeat(32) })
        .homeDomain,
    ).toBe('demo.example');
  });
});

describe('private network blocking', () => {
  it.each([
    ['10.1.2.3', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['192.168.1.1', true],
    ['127.0.0.1', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['0.0.0.0', true],
    ['::1', true],
    ['fd00::1', true],
    ['fe80::1', true],
    ['::ffff:10.0.0.1', true],
    ['::ffff:127.0.0.1', true],
    ['not-an-ip', true],
    ['8.8.8.8', false],
    ['1.1.1.1', false],
    ['172.32.0.1', false],
    ['2606:4700:4700::1111', false],
  ])('%s private=%s', (ip, priv) => {
    expect(isPrivateAddress(ip)).toBe(priv);
  });

  it('refuses to connect to private addresses, by IP or by name', async () => {
    await expect(safeFetch('http://127.0.0.1:9/')).rejects.toThrow(/private network/);
    await expect(safeFetch('http://10.0.0.1/')).rejects.toThrow(/private network/);
    await expect(safeFetch('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /private network/,
    );
    await expect(safeFetch('http://localhost:9/')).rejects.toThrow(/private network/);
    await expect(safeFetch('ftp://example.com/')).rejects.toThrow(/protocol/);
  });

  it('allows loopback only when asked (local mode)', async () => {
    await expect(safeFetch('http://127.0.0.1:9/', { allowLoopback: true })).rejects.not.toThrow(
      /private network/,
    );
  });
});
