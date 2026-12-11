import net, { type AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeResolve, guardResolving } from './__fixtures__/host-guard';
import {
  classifyAddress,
  classifyHostName,
  createHostGuard,
  guardedSocket,
  hostNameRefusal,
  HostRefusedError,
  parseIpv4Literal,
  TENANT_HOST_POLICY,
  type HostPolicy,
} from './host-policy';

const PRIVATE_OK: HostPolicy = { allowPrivate: true };

describe('classifyAddress', () => {
  it.each([
    // IPv4: always refused
    ['0.0.0.0', 'internal'],
    ['0.1.2.3', 'internal'],
    ['127.0.0.1', 'internal'],
    ['127.255.255.254', 'internal'],
    ['169.254.169.254', 'internal'],
    ['169.254.0.1', 'internal'],
    ['224.0.0.1', 'internal'],
    ['239.255.255.255', 'internal'],
    ['240.0.0.1', 'internal'],
    ['255.255.255.255', 'internal'],
    // IPv4: private
    ['10.0.0.5', 'private'],
    ['10.255.255.255', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'private'],
    ['100.127.255.255', 'private'],
    ['192.0.0.8', 'private'],
    ['198.18.0.1', 'private'],
    // IPv4: public, including the neighbours of each range
    ['8.8.8.8', null],
    ['9.255.255.255', null],
    ['11.0.0.0', null],
    ['172.15.255.255', null],
    ['172.32.0.0', null],
    ['192.167.255.255', null],
    ['192.169.0.0', null],
    ['100.63.255.255', null],
    ['100.128.0.0', null],
    ['126.255.255.255', null],
    ['128.0.0.0', null],
    ['169.253.255.255', null],
    ['169.255.0.0', null],
    ['223.255.255.255', null],
    ['203.0.113.10', null],
    // IPv6: always refused
    ['::', 'internal'],
    ['::1', 'internal'],
    ['0:0:0:0:0:0:0:1', 'internal'],
    ['fe80::1', 'internal'],
    ['fe80::1%en0', 'internal'],
    ['febf::1', 'internal'],
    ['ff02::1', 'internal'],
    ['100::1', 'internal'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'internal'], // Teredo
    // IPv6 forms that embed an IPv4 address: classified as that address
    ['::ffff:127.0.0.1', 'internal'],
    ['::ffff:7f00:1', 'internal'],
    ['::ffff:169.254.169.254', 'internal'],
    ['::ffff:a9fe:a9fe', 'internal'],
    ['0:0:0:0:0:ffff:a9fe:a9fe', 'internal'],
    ['::ffff:0:127.0.0.1', 'internal'], // IPv4-translated
    ['::127.0.0.1', 'internal'], // IPv4-compatible
    ['::169.254.169.254', 'internal'],
    ['64:ff9b::a9fe:a9fe', 'internal'], // NAT64
    ['64:ff9b::7f00:1', 'internal'],
    ['2002:a9fe:a9fe::1', 'internal'], // 6to4
    ['2002:7f00:1::', 'internal'],
    ['::ffff:10.0.0.5', 'private'],
    ['::ffff:a00:5', 'private'],
    ['64:ff9b::10.0.0.5', 'private'],
    ['2002:c0a8:101::1', 'private'],
    ['::ffff:8.8.8.8', null],
    ['64:ff9b::808:808', null],
    ['2002:808:808::1', null],
    // IPv6: private
    ['fc00::1', 'private'],
    ['fd12:3456:789a::1', 'private'],
    ['fec0::1', 'private'],
    ['64:ff9b:1::1', 'private'],
    // IPv6: public
    ['2001:4860:4860::8888', null],
    ['2606:4700::1111', null],
    ['fe00::1', null],
    ['fbff::1', null],
  ])('%s → %s', (ip, expected) => {
    expect(classifyAddress(ip)).toBe(expected);
  });

  it('treats anything that is not an IP address as internal (fail closed)', () => {
    expect(classifyAddress('db.example.com')).toBe('internal');
    expect(classifyAddress('')).toBe('internal');
    expect(classifyAddress('2130706433')).toBe('internal');
  });
});

describe('parseIpv4Literal', () => {
  it.each([
    ['2130706433', '127.0.0.1'],
    ['0x7f.1', '127.0.0.1'],
    ['0x7F000001', '127.0.0.1'],
    ['0177.0.0.1', '127.0.0.1'],
    ['0177.0.0.01', '127.0.0.1'],
    ['127.1', '127.0.0.1'],
    ['127.0.1', '127.0.0.1'],
    ['0', '0.0.0.0'],
    ['0x0', '0.0.0.0'],
    ['0x', '0.0.0.0'],
    ['2852039166', '169.254.169.254'],
    ['0xa9.0xfe.0xa9.0xfe', '169.254.169.254'],
    ['0251.0376.0251.0376', '169.254.169.254'],
    ['0xa9fea9fe', '169.254.169.254'],
    ['169.16689662', '169.254.169.254'],
    ['167772165', '10.0.0.5'],
    ['8.8.8.8', '8.8.8.8'],
    ['8.8.8.8.', '8.8.8.8'],
  ])('%s → %s', (host, expected) => {
    expect(parseIpv4Literal(host)).toBe(expected);
  });

  it.each(['256.0.0.1', '1.2.3.4.5', '4294967296', '08.0.0.1', 'db.123', '1..2'])('%s is not a valid address', (host) => {
    expect(parseIpv4Literal(host)).toBe('invalid');
  });

  it.each(['db.example.com', '1e100.net', '123.example.com', 'localhost', '0x1g'])('%s is a name', (host) => {
    expect(parseIpv4Literal(host)).toBeNull();
  });
});

describe('classifyHostName', () => {
  it.each([
    // literals in every form
    ['127.0.0.1', 'internal'],
    ['2130706433', 'internal'],
    ['0x7f.1', 'internal'],
    ['0177.0.0.1', 'internal'],
    ['0xa9fea9fe', 'internal'],
    ['[::1]', 'internal'],
    ['[::ffff:169.254.169.254]', 'internal'],
    ['::ffff:127.0.0.1', 'internal'],
    ['[fe80::1%25en0]', 'internal'],
    ['10.0.0.5', 'private'],
    ['167772165', 'private'],
    ['[fd00::1]', 'private'],
    ['8.8.8.8', null],
    ['[2001:4860:4860::8888]', null],
    ['256.1.1.1', 'internal'], // not an address at all: fail closed
    // names: always refused
    ['localhost', 'internal'],
    ['LOCALHOST', 'internal'],
    ['localhost.', 'internal'],
    ['db.localhost', 'internal'],
    ['localhost.localdomain', 'internal'],
    ['ip6-localhost', 'internal'],
    ['metadata', 'internal'],
    ['metadata.google.internal', 'internal'],
    ['Metadata.Google.Internal.', 'internal'],
    ['metadata.goog', 'internal'],
    ['instance-data.ec2.internal', 'internal'],
    // not a host name: pg reads a leading "/" as a socket directory
    ['/var/run/postgresql', 'internal'],
    ['/tmp', 'internal'],
    ['db.example.com:5432', 'internal'],
    ['db example.com', 'internal'],
    ['', 'internal'],
    ['  ', 'internal'],
    // names: private-use
    ['db.internal', 'private'],
    ['warehouse.corp.internal', 'private'],
    ['ip-10-0-0-5.ec2.internal', 'private'],
    ['postgres.default.svc.cluster.local', 'private'],
    ['printer.local', 'private'],
    ['db.lan', 'private'],
    ['nas.home.arpa', 'private'],
    ['db.corp', 'private'],
    ['postgres', 'private'], // single label: the server's search domains
    // public names
    ['db.example.com', null],
    ['abc.eu-west-1.aws.clickhouse.cloud', null],
    ['internal.example.com', null],
    ['localhost.example.com', null],
  ])('%s → %s', (host, expected) => {
    expect(classifyHostName(host)).toBe(expected);
  });
});

describe('hostNameRefusal', () => {
  it('refuses internal hosts under every policy, and private ones only for tenants', () => {
    expect(hostNameRefusal('169.254.169.254', PRIVATE_OK)).toMatchObject({ refusal: 'internal', by: 'name' });
    expect(hostNameRefusal('localhost', PRIVATE_OK)).toBeInstanceOf(HostRefusedError);
    expect(hostNameRefusal('10.0.0.5', TENANT_HOST_POLICY)).toMatchObject({ refusal: 'private' });
    expect(hostNameRefusal('10.0.0.5', PRIVATE_OK)).toBeNull();
    expect(hostNameRefusal('db.internal', PRIVATE_OK)).toBeNull();
    expect(hostNameRefusal('db.example.com', TENANT_HOST_POLICY)).toBeNull();
  });

  it('says why in plain words, naming the host', () => {
    expect(hostNameRefusal('localhost', TENANT_HOST_POLICY)?.message).toBe(
      '"localhost" is a loopback, link-local, cloud metadata or other internal address. query.new never connects to these.',
    );
    expect(hostNameRefusal('10.0.0.5', TENANT_HOST_POLICY)?.message).toMatch(/^"10\.0\.0\.5" is a private network address .*use a public endpoint\.$/);
  });
});

describe('cloud metadata endpoints', () => {
  // [provider, endpoint, source]; each refused in every org, the deployment's own included.
  const ENDPOINTS: [string, string, string][] = [
    ['AWS IMDS', '169.254.169.254', 'docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html'],
    ['AWS IMDS', 'fd00:ec2::254', 'docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html'],
    ['AWS IMDS', 'instance-data.ec2.internal', 'EC2 instance DNS'],
    ['AWS EKS Pod Identity', '169.254.170.23', 'docs.aws.amazon.com/eks/latest/userguide/pod-id-agent-setup.html'],
    ['AWS EKS Pod Identity', 'fd00:ec2::23', 'docs.aws.amazon.com/eks/latest/userguide/pod-id-agent-setup.html'],
    ['GCP', '169.254.169.254', 'cloud.google.com/compute/docs/metadata/querying-metadata'],
    ['GCP', 'metadata.google.internal', 'cloud.google.com/compute/docs/metadata/querying-metadata'],
    ['GCP', 'metadata.goog', 'cloud.google.com/compute/docs/metadata/querying-metadata'],
    ['GCP', 'fd20:ce::254', 'cloud.google.com/compute/docs/metadata/querying-metadata'],
    ['Azure IMDS', '169.254.169.254', 'learn.microsoft.com/en-us/azure/virtual-machines/instance-metadata-service'],
    ['Azure WireServer', '168.63.129.16', 'learn.microsoft.com/en-us/azure/virtual-network/what-is-ip-address-168-63-129-16'],
    ['Alibaba Cloud', '100.100.100.200', 'alibabacloud.com/help/en/ecs/user-guide/view-instance-metadata'],
    ['Oracle OCI', '169.254.169.254', 'docs.oracle.com/en-us/iaas/Content/Compute/Tasks/gettingmetadata.htm'],
    ['Oracle OCI', 'fd00:c1::a9fe:a9fe', 'cloud-init DataSourceOracle IPV6_METADATA_ROOT'],
    ['Oracle Cloud Classic', '192.0.0.192', 'docs.oracle.com/cloud-machine/latest/stcomputecs/ELUSE/GUID-D0905B84-1B6D-4058-BA3D-4F7385B062C1.htm'],
    ['DigitalOcean', '169.254.169.254', 'docs.digitalocean.com/products/droplets/how-to/access-metadata/'],
    ['Tencent Cloud', 'metadata.tencentyun.com', 'tencentcloud.com/document/product/213/4934'],
    ['OpenStack', '169.254.169.254', 'docs.openstack.org/nova/latest/user/metadata.html'],
    ['OpenStack', 'fe80::a9fe:a9fe', 'docs.openstack.org/nova/latest/user/metadata.html'],
    ['IBM Cloud VPC', '169.254.169.254', 'cloud.ibm.com/docs/vpc?topic=vpc-service-endpoints-for-vpc'],
    ['IBM Cloud VPC', 'api.metadata.cloud.ibm.com', 'cloud.ibm.com/docs/vpc?topic=vpc-service-endpoints-for-vpc'],
    ['Akamai (Linode)', 'fd00:a9fe:a9fe::1', 'techdocs.akamai.com/cloud-computing/docs/metadata-service-api'],
  ];
  const ADDRESSES = [...new Set(ENDPOINTS.map(([, endpoint]) => endpoint).filter((e) => net.isIP(e)))];
  const NAMES = [...new Set(ENDPOINTS.map(([, endpoint]) => endpoint).filter((e) => !net.isIP(e)))];

  it.each(ENDPOINTS)('%s %s is internal (%s)', (_provider, endpoint) => {
    expect(classifyHostName(endpoint)).toBe('internal');
    for (const policy of [TENANT_HOST_POLICY, PRIVATE_OK]) {
      expect(hostNameRefusal(endpoint, policy)).toMatchObject({ refusal: 'internal', by: 'name' });
    }
  });

  it.each(ADDRESSES)('a name resolving to %s is refused for tenants and the deployment org', async (address) => {
    const guard = guardResolving({ 'db.example.com': address });
    for (const policy of [TENANT_HOST_POLICY, PRIVATE_OK]) {
      await expect(guard.check('db.example.com', policy)).rejects.toMatchObject({ refusal: 'internal', by: 'address' });
    }
  });

  it.each(NAMES)('%s is refused by name before DNS, even when it resolves public', async (name) => {
    const guard = guardResolving({ [name]: '203.0.113.10' });
    for (const policy of [TENANT_HOST_POLICY, PRIVATE_OK]) {
      await expect(guard.check(name, policy)).rejects.toMatchObject({ refusal: 'internal', by: 'name' });
    }
    expect(guard.calls).toEqual([]);
  });

  it.each([
    // the IPv4 endpoints outside link-local, in every embedding
    '::ffff:100.100.100.200',
    '::ffff:6464:64c8',
    '::ffff:0:100.100.100.200',
    '::100.100.100.200',
    '64:ff9b::6464:64c8',
    '2002:6464:64c8::1',
    '::ffff:168.63.129.16',
    '64:ff9b::a83f:8110',
    '2002:a83f:8110::',
    '::ffff:192.0.0.192',
    '64:ff9b::c000:c0',
    // the IPv6 endpoints, spelled other ways
    'FD00:EC2::254',
    'fd00:ec2:0:0:0:0:0:254',
    'fd00:ec2::254%eth0',
    'fd00:c1::169.254.169.254',
    'fd20:00ce:0000::0254',
  ])('%s is internal', (ip) => {
    expect(classifyAddress(ip)).toBe('internal');
    expect(hostNameRefusal(`[${ip.replace('%', '%25')}]`, PRIVATE_OK)).toMatchObject({ refusal: 'internal' });
  });

  it.each([
    ['100.100.100.201', 'private'],
    ['::ffff:100.100.100.199', 'private'],
    ['192.0.0.193', 'private'],
    ['fd00:ec2::253', 'private'],
    ['fd00:ec2::254:1', 'private'],
    ['fd20:ce::255', 'private'],
    ['168.63.129.15', null],
    ['168.63.129.17', null],
  ])('neighbour %s keeps its range (%s)', (ip, expected) => {
    expect(classifyAddress(ip)).toBe(expected);
  });
});

describe('HostGuard.check', () => {
  it('refuses a name when any address it resolves to is refused, without echoing the address', async () => {
    const guard = guardResolving({ 'mixed.example.com': ['203.0.113.10', '169.254.169.254'] });
    const error = await guard.check('mixed.example.com', PRIVATE_OK).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'HostRefusedError', refusal: 'internal', by: 'address' });
    expect((error as Error).message).toMatch(/^"mixed\.example\.com" resolves to a loopback/);
    expect((error as Error).message).not.toContain('169.254');
  });

  it('checks IPv6 answers and IPv4-mapped ones', async () => {
    const guard = guardResolving({ 'v6.example.com': ['2001:db8::1', '::ffff:127.0.0.1'], 'ula.example.com': 'fd00::5' });
    await expect(guard.check('v6.example.com', PRIVATE_OK)).rejects.toMatchObject({ refusal: 'internal' });
    await expect(guard.check('ula.example.com', TENANT_HOST_POLICY)).rejects.toMatchObject({ refusal: 'internal' });
    await expect(guard.check('ula.example.com', PRIVATE_OK)).resolves.toBeUndefined();
  });

  it('refuses private answers for tenants and allows them when the policy does', async () => {
    const guard = guardResolving({ 'db.example.com': '10.0.0.5' });
    await expect(guard.check('db.example.com', TENANT_HOST_POLICY)).rejects.toMatchObject({ refusal: 'internal', by: 'address' });
    await expect(guard.check('db.example.com', PRIVATE_OK)).resolves.toBeUndefined();
  });

  it('decides literals and refused names without DNS', async () => {
    const guard = guardResolving({});
    for (const host of ['2130706433', '0x7f.1', '0177.0.0.1', '[::1]', 'localhost', 'metadata.google.internal', '/var/run/postgresql']) {
      await expect(guard.check(host, PRIVATE_OK)).rejects.toBeInstanceOf(HostRefusedError);
    }
    await expect(guard.check('8.8.8.8', TENANT_HOST_POLICY)).resolves.toBeUndefined();
    expect(guard.calls).toEqual([]);
  });

  it('passes deployment DNS failures through for the adapter to describe', async () => {
    await expect(guardResolving({}).check('nowhere.example.com', PRIVATE_OK)).rejects.toMatchObject({ code: 'ENOTFOUND' });
  });
});

describe('tenant DNS error normalization', () => {
  afterEach(() => vi.restoreAllMocks());

  for (const surface of ['check', 'lookup'] as const) {
    const run = (guard: ReturnType<typeof createHostGuard>, policy: HostPolicy) =>
      surface === 'check'
        ? guard.check('svc.namespace', policy)
        : new Promise((resolve, reject) => guard.lookup(policy)('svc.namespace', { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses))));

    it.each(['10.0.0.5', '127.0.0.1'])(`${surface}: hides refused resolutions and failed lookups behind the same tenant error (%s)`, async (address) => {
      const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const missing = Object.assign(new Error('getaddrinfo ENOTFOUND svc.namespace'), { code: 'ENOTFOUND' });
      const refused = await run(guardResolving({ 'svc.namespace': address }), TENANT_HOST_POLICY).catch((e: unknown) => e);
      const failed = await run(createHostGuard(async () => { throw missing; }), TENANT_HOST_POLICY).catch((e: unknown) => e);
      for (const error of [refused, failed]) {
        expect(error).toBeInstanceOf(HostRefusedError);
        expect(error).toMatchObject({ message: '"svc.namespace" could not be reached. Check the host and use a public endpoint.', refusal: 'internal', by: 'address' });
        expect(error).not.toHaveProperty('code');
        expect(error).not.toHaveProperty('cause');
      }
      expect(log).toHaveBeenCalledWith('[host-policy] Host resolution refused', 'svc.namespace', missing);
      expect(log).toHaveBeenCalledWith('[host-policy] Host resolution refused', 'svc.namespace', expect.objectContaining({ refusal: address === '10.0.0.5' ? 'private' : 'internal' }));
    });

    it(`${surface}: passes a transient tenant DNS failure through with its code`, async () => {
      const transient = Object.assign(new Error('getaddrinfo EAI_AGAIN svc.namespace'), { code: 'EAI_AGAIN' });
      await expect(run(createHostGuard(async () => { throw transient; }), TENANT_HOST_POLICY)).rejects.toBe(transient);
    });

    it(`${surface}: preserves deployment policy diagnostics and private access`, async () => {
      const missing = Object.assign(new Error('getaddrinfo ENOTFOUND svc.namespace'), { code: 'ENOTFOUND' });
      await expect(run(createHostGuard(async () => { throw missing; }), PRIVATE_OK)).rejects.toBe(missing);
      await expect(run(guardResolving({ 'svc.namespace': '10.0.0.5' }), PRIVATE_OK)).resolves.not.toThrow();
      await expect(run(guardResolving({ 'svc.namespace': '127.0.0.1' }), PRIVATE_OK)).rejects.toMatchObject({
        message: '"svc.namespace" resolves to a loopback, link-local, cloud metadata or other internal address. query.new never connects to these.',
      });
    });
  }
});

describe('HostGuard.lookup and guardedSocket (DNS rebinding)', () => {
  let server: net.Server;
  let port: number;
  let accepted = 0;

  beforeAll(async () => {
    server = net.createServer((socket) => {
      accepted++;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  function connect(socket: net.Socket, host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', reject);
      socket.connect(port, host);
    });
  }

  it('refuses at connect time a name that resolved public when checked', async () => {
    let answer = '203.0.113.10';
    const guard = createHostGuard(fakeResolve({ 'rebind.example.com': () => answer }));
    await guard.check('rebind.example.com', TENANT_HOST_POLICY);
    answer = '127.0.0.1';
    const before = accepted;
    const error = await connect(guardedSocket(guard.lookup(TENANT_HOST_POLICY)), 'rebind.example.com').catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'HostRefusedError', refusal: 'internal', by: 'address' });
    expect(accepted).toBe(before);
  });

  it('answers the all-addresses form Node uses for autoSelectFamily, filtered by family', async () => {
    const lookup = createHostGuard(fakeResolve({ 'dual.example.com': ['203.0.113.10', '2001:db8::1'] })).lookup(TENANT_HOST_POLICY);
    const all = await new Promise((resolve, reject) => lookup('dual.example.com', { all: true }, (e, a) => (e ? reject(e) : resolve(a))));
    expect(all).toEqual([
      { address: '203.0.113.10', family: 4 },
      { address: '2001:db8::1', family: 6 },
    ]);
    const v6 = await new Promise((resolve, reject) => lookup('dual.example.com', { family: 6 }, (e, a, f) => (e ? reject(e) : resolve([a, f]))));
    expect(v6).toEqual(['2001:db8::1', 6]);
  });

  it('refuses a refused name in the lookup itself', async () => {
    const guard = guardResolving({ localhost: '127.0.0.1' });
    const error = await connect(guardedSocket(guard.lookup(PRIVATE_OK)), 'localhost').catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'HostRefusedError', by: 'name' });
    expect(guard.calls).toEqual([]);
  });
});
