import { createServer, connect, type AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import {
  ConversationDestinationRefused,
  resolveConversationDestination,
  startConversationProxy,
  startMessagesProxy,
  messagesNetworkHosts,
} from '../src/conversation-egress.js';

const publicIp = '203.0.113.10';

describe('conversation destination guard', () => {
  it('resolves once, checks all answers and selects the pinned address', async () => {
    const hosts: string[] = [];
    const result = await resolveConversationDestination(
      'https://EXAMPLE.com./resource',
      async (host) => {
        hosts.push(host);
        return [publicIp, '2001:db8::1'];
      },
    );
    expect(hosts).toEqual(['example.com']);
    expect(result).toEqual({ host: 'example.com', ip: publicIp, family: 4 });
    for (const addresses of [
      [],
      ['127.0.0.1'],
      [publicIp, '10.1.2.3'],
      ['169.254.169.254'],
      ['::ffff:7f00:1'],
      ['fd00::1'],
      ['invalid'],
    ]) {
      await expect(
        resolveConversationDestination('https://example.com/', async () => addresses),
      ).rejects.toBeInstanceOf(ConversationDestinationRefused);
    }
  });

  it('distinguishes DNS transport failure from policy denial', async () => {
    const failure = new Error('synthetic dns failure');
    await expect(
      resolveConversationDestination('https://example.com/', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });

  it('refuses prohibited URLs before DNS', async () => {
    let lookups = 0;
    for (const url of [
      'https://bcres.paragonrels.com/',
      'https://www.realtor.ca/',
      'https://vancouver.craigslist.org/',
      'https://8.8.8.8/',
      'https://example.com:8443/',
      'http://example.com/',
    ]) {
      await expect(
        resolveConversationDestination(url, async () => {
          lookups += 1;
          return [publicIp];
        }),
      ).rejects.toBeInstanceOf(ConversationDestinationRefused);
    }
    expect(lookups).toBe(0);
  });

  it('checks all DNS answers even for a configured exact host', async () => {
    const host = 'bcres.paragonrels.com';
    const url = 'https://' + host + '/report';
    expect(await resolveConversationDestination(url, async () => [publicIp], [host])).toEqual({
      host,
      ip: publicIp,
      family: 4,
    });
    await expect(
      resolveConversationDestination(url, async () => [publicIp, '10.1.2.3'], [host]),
    ).rejects.toBeInstanceOf(ConversationDestinationRefused);
    await expect(
      resolveConversationDestination(
        'https://other.paragonrels.com/',
        async () => {
          throw new Error('DNS must not run');
        },
        [host],
      ),
    ).rejects.toBeInstanceOf(ConversationDestinationRefused);
  });

  it.each(['general', 'authorized', 'messages'] as const)(
    '%s CONNECT checks authentication and destination before dialing a pinned public IP',
    async (mode) => {
      const dials: string[] = [];
      const target = createServer((socket) => {
        socket.end('local test fixture');
      });
      await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
      const targetPort = (target.address() as AddressInfo).port;
      const dependencies = {
        resolve: async (host: string) =>
          host === 'mixed.example' || host === 'instantmessaging-pa.clients6.google.com'
            ? [publicIp, '192.168.1.1']
            : [publicIp],
        dial: (ip: string, family: 4 | 6) => {
          dials.push(ip + '/' + family);
          // Fixture only; the production dial uses exactly the checked IP.
          return connect(targetPort, '127.0.0.1');
        },
      };
      const proxy =
        mode === 'messages'
          ? await startMessagesProxy(
              messagesNetworkHosts('instantmessaging-pa.clients6.google.com')!,
              dependencies,
            )
          : await startConversationProxy({
              ...dependencies,
              authorizedSourceHosts: mode === 'authorized' ? ['bcres.paragonrels.com'] : [],
            });
      const goodHost = mode === 'messages' ? 'messages.google.com:443' : 'example.com:443';
      const port = Number(new URL(proxy.server).port);
      const auth =
        'Proxy-Authorization: Basic ' +
        Buffer.from(proxy.username + ':' + proxy.password).toString('base64') +
        '\r\n';
      async function wire(message: string): Promise<string> {
        return new Promise((resolve, reject) => {
          const socket = connect(port, '127.0.0.1', () => socket.write(message));
          let text = '';
          socket.setTimeout(3000, () => socket.destroy(new Error('test timeout')));
          socket.on('data', (data) => {
            text += data.toString();
          });
          socket.on('error', reject);
          socket.on('end', () => resolve(text));
        });
      }
      async function tunnel(authority: string, authenticated = true) {
        return wire(
          'CONNECT ' +
            authority +
            ' HTTP/1.1\r\nHost: ' +
            authority +
            '\r\n' +
            (authenticated ? auth : '') +
            '\r\n',
        );
      }
      try {
        expect(await tunnel(goodHost, false)).toMatch(/^HTTP\/1\.1 407/);
        for (const authority of [
          ...(mode === 'authorized' ? [] : ['bcres.paragonrels.com:443']),
          'other.paragonrels.com:443',
          'sub.bcres.paragonrels.com:443',
          'www.realtor.ca:443',
          'craigslist.org:443',
          'mixed.example:443',
          '127.0.0.1:443',
          'example.com:8443',
          ...(mode === 'messages'
            ? [
                'example.com:443',
                'instantmessaging-pa.clients6.google.com:443',
                'mail.google.com:443',
              ]
            : ['messages.google.com:443']),
        ]) {
          expect(await tunnel(authority), authority).toMatch(/^HTTP\/1\.1 403/);
        }
        expect(
          await wire(
            'GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n',
          ),
        ).toMatch(/^HTTP\/1\.1 403/);
        expect(dials).toEqual([]);
        if (mode === 'authorized') {
          expect(await tunnel('bcres.paragonrels.com:443', false)).toMatch(/^HTTP\/1\.1 407/);
          expect(await tunnel('bcres.paragonrels.com:443')).toContain('200 Connection Established');
          expect(dials).toEqual([publicIp + '/4']);
          dials.length = 0;
        }
        expect(await tunnel(goodHost)).toContain('200 Connection Established');
        expect(dials).toEqual([publicIp + '/4']);
      } finally {
        await proxy.close();
        await new Promise<void>((resolve) => target.close(() => resolve()));
      }
    },
  );
  it('tries another previously validated IP before establishing a CONNECT tunnel', async () => {
    const dials: string[] = [];
    let lookups = 0;
    const target = createServer((socket) => socket.end('fixture'));
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const port = (target.address() as AddressInfo).port;
    const proxy = await startConversationProxy({
      resolve: async () => {
        lookups += 1;
        return [publicIp, '203.0.113.11'];
      },
      dial: (ip) => {
        dials.push(ip);
        if (ip === publicIp) throw new Error('first address unavailable');
        return connect(port, '127.0.0.1');
      },
    });
    try {
      const text = await new Promise<string>((resolve, reject) => {
        const auth = Buffer.from(proxy.username + ':' + proxy.password).toString('base64');
        const socket = connect(Number(new URL(proxy.server).port), '127.0.0.1', () =>
          socket.write(
            'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nProxy-Authorization: Basic ' +
              auth +
              '\r\n\r\n',
          ),
        );
        let output = '';
        socket.on('data', (data) => {
          output += data.toString();
        });
        socket.on('error', reject);
        socket.setTimeout(3000, () => socket.destroy(new Error('test timeout')));
        socket.on('end', () => resolve(output));
      });
      expect(text).toContain('200 Connection Established');
      expect(dials).toEqual([publicIp, '203.0.113.11']);
      expect(lookups).toBe(1);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });
});
