import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, readlink, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseScanReply, scanBuffer, scanFiles } from '../../server/integrations/clamav.js';
import { planDns, originRecords } from '../../server/lib/hosting-dns.js';
import {
  HOSTED_CSP, contentFlags, fileTypeProblem, limitsFrom, linkedHosts, normalSitePath, prepareUpload,
  quotaProblem, validHostname, versionsToPrune,
} from '../../server/lib/hosting-policy.js';
import { activateVersion, deactivateSite, liveVersionOnDisk, readVersionFiles, removeSite, sitePaths, siteFolders, writeVersion } from '../../server/lib/hosting-storage.js';

const source = (file) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const b64 = (text) => Buffer.from(text).toString('base64');
const limits = limitsFrom({ max_account_mb: 1, max_files: 5, max_file_mb: 1, max_versions: 3, pool_gb: 1 });

test('site paths cannot leave the site folder or hide files', () => {
  assert.equal(normalSitePath('blog/post.html'), 'blog/post.html');
  assert.equal(normalSitePath('/index.html'), 'index.html');
  for (const bad of ['../etc/passwd', 'a/../../b.html', 'a//b.html', '.htaccess', 'a/.git/config', 'a\\b.html', 'a/./b.html', 'x\u0000.html', '']) {
    assert.equal(normalSitePath(bad), null, bad);
  }
});

test('hostnames must be plain DNS names', () => {
  assert.equal(validHostname('Foo.Is-Cool.dev.'), 'foo.is-cool.dev');
  for (const bad of ['..', '../x', 'a..b.dev', 'foo', 'foo/bar.dev', '-a.dev']) assert.equal(validHostname(bad), '', bad);
});

test('only static file types are accepted, whatever the name says', () => {
  assert.equal(fileTypeProblem('index.html', Buffer.from('<h1>')), null);
  assert.equal(fileTypeProblem('img/logo.png', Buffer.from([0x89, 0x50])), null);
  assert.match(fileTypeProblem('setup.exe', Buffer.from('x')), /Executables/);
  assert.match(fileTypeProblem('app.apk', Buffer.from('x')), /Executables/);
  assert.match(fileTypeProblem('main.js', Buffer.from('x')), /scripts/);
  assert.match(fileTypeProblem('shell.php', Buffer.from('x')), /server code/);
  assert.match(fileTypeProblem('README', Buffer.from('x')), /no file extension/);
  assert.match(fileTypeProblem('photo.jpg', Buffer.from([0x4d, 0x5a, 0x90])), /Windows executable/);
  assert.match(fileTypeProblem('pic.png', Buffer.from([0x50, 0x4b, 0x03, 0x04])), /zip/);
});

test('uploads need index.html and must fit the file limits', () => {
  assert.match(prepareUpload([], limits).error, /no files/);
  assert.match(prepareUpload([{ path: 'about.html', content: b64('x') }], limits).error, /index\.html/);
  assert.match(prepareUpload([{ path: 'index.html', content: b64('a') }, { path: 'INDEX.html', content: b64('b') }], limits).error, /more than once/);
  assert.match(prepareUpload([{ path: 'index.html', content: b64('a') }, { path: 'docs.html', content: b64('a') }, { path: 'docs.html/a.html', content: b64('b') }], limits).error, /both a file and a folder/);
  assert.match(prepareUpload(Array.from({ length: 6 }, (_, index) => ({ path: `p${index}.html`, content: b64('x') })), limits).error, /at most 5 files/);
  assert.match(prepareUpload([{ path: 'index.html', content: Buffer.alloc(1024 * 1024 + 1).toString('base64') }], limits).error, /at most 1\.0 MB/);
  assert.match(prepareUpload([{ path: 'index.html', content: 'not base64!' }], limits).error, /base64/);
  const ok = prepareUpload([{ path: 'index.html', content: '<h1>Hi</h1>', encoding: 'utf8' }, { path: 'css/site.css', content: b64('body{}') }], limits);
  assert.equal(ok.files.length, 2);
  assert.equal(ok.bytes, 17);
});

test('saved versions count toward the account limit and the pool caps everyone', () => {
  assert.equal(quotaProblem({ newBytes: 100, keptAccountBytes: 100, poolUsedBytes: 0 }, limits), null);
  assert.match(quotaProblem({ newBytes: 600_000, keptAccountBytes: 600_000, poolUsedBytes: 0 }, limits), /counting saved versions/);
  assert.match(quotaProblem({ newBytes: 10, keptAccountBytes: 0, poolUsedBytes: limits.poolBytes }, limits), /storage is full/);
  assert.equal(quotaProblem({ newBytes: 10, keptAccountBytes: 0, poolUsedBytes: limits.poolBytes, prunedBytes: 10 }, limits), null);
});

test('old versions are pruned but the live and held versions are kept', () => {
  const versions = [{ id: 'v5' }, { id: 'v4', status: 'held' }, { id: 'v3' }, { id: 'v2' }, { id: 'v1' }];
  assert.deepEqual(versionsToPrune(versions, { maxVersions: 3, liveVersionId: 'v5' }).map((v) => v.id), ['v3', 'v2', 'v1']);
  assert.deepEqual(versionsToPrune(versions, { maxVersions: 5, liveVersionId: 'v1' }).map((v) => v.id), ['v2']);
  assert.deepEqual(versionsToPrune([{ id: 'a' }, { id: 'b' }], { maxVersions: 5, liveVersionId: 'a' }), []);
});

test('pages that collect logins, card details or imitate brands are flagged for review', () => {
  const file = (text, name = 'index.html') => ({ path: name, buffer: Buffer.from(text) });
  const kinds = (files, options) => contentFlags(files, options).map((flag) => flag.flag);
  assert.deepEqual(kinds([file('<h1>My portfolio</h1>')], { brands: ['paypal'] }), []);
  assert.deepEqual(kinds([file('<form><input type="password" name="pw"></form>')]), ['password_field']);
  assert.deepEqual(kinds([file('<input name="card_number">')]), ['payment_field']);
  assert.deepEqual(kinds([file('<form action="https://evil.example/collect"><input name=q></form>')], { hostname: 'me.is-cool.dev' }), ['external_form']);
  assert.deepEqual(kinds([file('<title>PayPal sign in</title><form><input name=email></form>')], { brands: ['paypal'] }), ['brand_form']);
  assert.deepEqual(kinds([file('<p>I love paypal</p>')], { brands: ['paypal'] }), []);
  assert.deepEqual(kinds([file('body{}', 'a.css')]), []);
  assert.deepEqual(linkedHosts('<a href="https://Bad.example/x">x</a><img src="//cdn.test/a.png">'), ['bad.example', 'cdn.test']);
});

test('hosting DNS replaces web records, keeps mail records and refuses delegations', () => {
  const desired = originRecords({ origin_ipv4: '203.0.113.5', origin_ipv6: '2001:DB8::5' });
  assert.deepEqual(desired, [{ type: 'A', content: '203.0.113.5' }, { type: 'AAAA', content: '2001:db8::5' }]);
  const plan = planDns([
    { id: '1', type: 'CNAME', content: 'me.github.io', proxied: false },
    { id: '2', type: 'MX', content: 'mx.example', proxied: false },
    { id: '3', type: 'A', content: '203.0.113.5', proxied: true },
  ], desired);
  assert.deepEqual(plan.conflicts.map((r) => r.id), ['1']);
  assert.deepEqual(plan.preserved.map((r) => r.id), ['2']);
  assert.deepEqual(plan.missing, [{ type: 'AAAA', content: '2001:db8::5' }]);
  assert.equal(planDns([{ id: 'x', type: 'A', content: '203.0.113.5', proxied: false }], desired).conflicts.length, 1);
  assert.equal(planDns([{ id: 'n', type: 'NS', content: 'ns1.example' }], desired).blocking.length, 1);
  assert.notEqual(plan.revision, planDns([], desired).revision);
});

test('versions are written whole and go live by switching one link', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hosting-'));
  try {
    const host = 'site.is-cool.dev';
    const v1 = '11111111-1111-4111-8111-111111111111';
    const v2 = '22222222-2222-4222-8222-222222222222';
    await writeVersion(root, host, v1, [{ path: 'index.html', buffer: Buffer.from('one') }, { path: 'a/b.css', buffer: Buffer.from('b{}') }]);
    await writeVersion(root, host, v2, [{ path: 'index.html', buffer: Buffer.from('two') }]);
    await activateVersion(root, host, v1);
    assert.equal(await readFile(path.join(sitePaths(root, host).current, 'index.html'), 'utf8'), 'one');
    await activateVersion(root, host, v2);
    assert.equal(await readlink(sitePaths(root, host).current), path.join('versions', v2));
    assert.equal(await liveVersionOnDisk(root, host), v2);
    assert.deepEqual((await readVersionFiles(root, host, v1)).map((file) => file.path).sort(), ['a/b.css', 'index.html']);
    await deactivateSite(root, host);
    await assert.rejects(lstat(sitePaths(root, host).current));
    await assert.rejects(writeVersion(root, host, '../escape', []), /Invalid version/);
    assert.throws(() => sitePaths(root, '../etc'), /Invalid hostname/);
    assert.deepEqual(await siteFolders(root), [host]);
    await removeSite(root, host);
    assert.deepEqual(await siteFolders(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function fakeClamd(handler) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      const chunks = [];
      socket.on('data', (data) => {
        chunks.push(data);
        const all = Buffer.concat(chunks);
        if (all.length >= 14 && all.subarray(-4).equals(Buffer.alloc(4))) socket.end(handler(all));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('the ClamAV client streams files and fails closed', async () => {
  assert.deepEqual(parseScanReply('stream: OK'), { clean: true, signature: null });
  assert.deepEqual(parseScanReply('stream: Eicar-Test-Signature FOUND'), { clean: false, signature: 'Eicar-Test-Signature' });
  assert.throws(() => parseScanReply('INSTREAM size limit exceeded. ERROR'), /could not scan/);

  const server = await fakeClamd((data) => (data.includes(Buffer.from('EICAR')) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0'));
  const options = { host: '127.0.0.1', port: server.address().port };
  try {
    assert.equal((await scanBuffer(Buffer.from('hello'), options)).clean, true);
    const result = await scanFiles([{ path: 'index.html', buffer: Buffer.from('ok') }, { path: 'x.txt', buffer: Buffer.from('EICAR') }], options);
    assert.deepEqual(result, { clean: false, path: 'x.txt', signature: 'Eicar-Test-Signature' });
  } finally {
    server.close();
  }
  await assert.rejects(scanBuffer(Buffer.from('x'), { host: '127.0.0.1', port: 1, timeoutMs: 1000 }));
});

test('hosting is an admin-toggled module that starts off and admin-only', async () => {
  const modules = await source('server/core/module-settings.js');
  const block = modules.slice(modules.indexOf('  hosting: {'), modules.indexOf('  design: {'));
  assert.match(block, /defaultEnabled: false/);
  assert.match(block, /admins_only: true/);
  assert.match(block, /max_account_mb: 100/);
  assert.match(block, /pool_gb: 50/);
  assert.match(block, /max_files: 1000/);
  assert.match(block, /max_versions: 5/);
  assert.match(block, /min_account_age_days: 30/);
});

test('publishing checks ownership and scans before anything is written or goes live', async () => {
  const hosting = await source('server/lib/hosting.js');
  const at = (text) => { const index = hosting.indexOf(text); assert.ok(index > -1, text); return index; };
  const publish = hosting.slice(at('export async function publishSite'));
  const order = ['eligibility(user', 'ownedSubdomain(user', 'openReportFor(hostname)', 'prepareUpload(files', 'quotaProblem(', 'scanFiles)(prepared.files', 'reviewFlags(prepared.files', 'storage.writeVersion(', 'storage.activateVersion('];
  const positions = order.map((text) => publish.indexOf(text));
  positions.forEach((position, index) => assert.ok(position > -1, order[index]));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(hosting, /status = 'taken_down'/);
});

test('staff functions check the role and Caddy only gets certificates for live sites', async () => {
  const staff = await source('server/functions/staffHosting.js');
  assert.match(staff, /\['admin', 'staff'\]\.includes\(user\.role\)/);
  const runner = await source('server/core/function-runner.js');
  assert.match(runner, /'manageHosting'/);
  assert.match(runner, /'staffHosting'/);
  const routes = await source('server/routes/hosting-routes.js');
  assert.match(routes, /\/api\/hosting\/tls-ask/);
  assert.match(routes, /serviceModule\(request\)/);
  const hosting = await source('server/lib/hosting.js');
  assert.match(hosting, /hostname = \$1 AND status = 'live'/);
});

test('the Caddy example serves read-only with the sandbox CSP and asks before issuing certificates', async () => {
  const caddyfile = await source('deploy/hosting/Caddyfile');
  assert.ok(caddyfile.includes(HOSTED_CSP));
  assert.match(caddyfile, /ask http:\/\/app:3001\/api\/hosting\/tls-ask/);
  assert.match(caddyfile, /vars_regexp \{host\}/);
  const compose = await source('deploy/hosting/compose.hosting.yml');
  assert.match(compose, /\/srv\/hosting:\/srv\/hosting:ro/);
  assert.match(compose, /clamav\/clamav/);
  assert.doesNotMatch(compose, /r2|workers/i);
});
