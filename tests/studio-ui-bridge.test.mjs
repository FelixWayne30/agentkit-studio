import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serveStudioUiAsset } from '../src/host/routes/http.mjs';
import { createVuePage } from '../src/client/components/vue-page.mjs';

function createMockResponse() {
  const state = { status: 0, headers: {}, body: null, ended: false };
  return {
    state,
    writeHead(status, headers = {}) {
      state.status = status;
      state.headers = headers;
      return this;
    },
    end(body) {
      state.body = body ?? null;
      state.ended = true;
    },
  };
}

test('serveStudioUiAsset serves static assets with strict MIME, cache policy, and path-traversal defense', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-ui-route-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'entry.js'), 'export const ok = true;\n');
  await writeFile(join(root, 'assets/chunk-abc.js'), 'export default 1;\n');
  await writeFile(join(root, 'secret.txt'), 'nope');

  const okEntry = createMockResponse();
  await serveStudioUiAsset({ method: 'GET', url: '/agentkit/ui/entry.js?v=1' }, okEntry, { rootDir: root, devOrigin: '' });
  assert.equal(okEntry.state.status, 200);
  assert.equal(okEntry.state.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(okEntry.state.headers['cache-control'], 'no-store');
  assert.equal(okEntry.state.headers['x-content-type-options'], 'nosniff');
  assert.match(okEntry.state.body.toString('utf8'), /export const ok = true/);

  const okChunk = createMockResponse();
  await serveStudioUiAsset({ method: 'HEAD', url: '/agentkit/ui/assets/chunk-abc.js' }, okChunk, { rootDir: root, devOrigin: '' });
  assert.equal(okChunk.state.status, 200);
  assert.equal(okChunk.state.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(okChunk.state.body, null);

  for (const bad of [
    { method: 'POST', url: '/agentkit/ui/entry.js' },
    { method: 'GET', url: '/agentkit/ui/../package.json' },
    { method: 'GET', url: '/agentkit/ui/%2e%2e/package.json' },
    { method: 'GET', url: '/agentkit/ui/secret.txt' },
    { method: 'GET', url: '/agentkit/ui/missing.js' },
  ]) {
    const res = createMockResponse();
    await serveStudioUiAsset(bad, res, { rootDir: root, devOrigin: '' });
    assert.equal(res.state.status, 404, `expected 404 for ${bad.method} ${bad.url}`);
  }
});

test('serveStudioUiAsset proxies loopback Vite dev origins and rejects non-loopback origins', async () => {
  const seen = [];
  const res = createMockResponse();
  await serveStudioUiAsset(
    { method: 'GET', url: '/agentkit/ui/entry.js', headers: { accept: 'text/javascript' } },
    res,
    {
      devOrigin: 'http://127.0.0.1:5173',
      fetchImpl: async (url, init) => {
        seen.push({ url, method: init.method, redirect: init.redirect });
        return new Response('export * from "/agentkit/ui/src/entry.ts";', {
          status: 200,
          headers: { 'content-type': 'text/javascript; charset=utf-8' },
        });
      },
    },
  );
  assert.equal(res.state.status, 200);
  assert.equal(res.state.headers['cache-control'], 'no-store');
  assert.equal(seen[0].url, 'http://127.0.0.1:5173/agentkit/ui/entry.js');
  assert.equal(seen[0].redirect, 'manual');

  for (const badOrigin of ['https://example.com', 'http://169.254.169.254', 'http://10.0.0.1:5173', 'file:///etc/passwd']) {
    const blocked = createMockResponse();
    await serveStudioUiAsset(
      { method: 'GET', url: '/agentkit/ui/entry.js' },
      blocked,
      { devOrigin: badOrigin, fetchImpl: () => { throw new Error('must not fetch'); } },
    );
    assert.equal(blocked.state.status, 403, `expected 403 for ${badOrigin}`);
  }
});

test('createVuePage mounts once per page and updates props in-place without unmounting', async () => {
  const headChildren = [];
  const doc = {
    head: { append(node) { headChildren.push(node); node.isConnected = true; } },
    querySelector() { return null; },
    createElement(tag) {
      const attrs = new Map();
      return {
        tag, rel: '', href: '', attrs,
        setAttribute(k, v) { attrs.set(k, String(v)); },
        remove() { const idx = headChildren.indexOf(this); if (idx >= 0) headChildren.splice(idx, 1); },
      };
    },
  };
  const refs = [];
  const effects = [];
  let refCursor = 0;
  let effectCursor = 0;
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef: initial => {
      const idx = refCursor++;
      if (!refs[idx]) refs[idx] = { current: initial };
      return refs[idx];
    },
    useState: initial => [initial, () => {}],
    useEffect: (fn, deps) => {
      const idx = effectCursor++;
      effects[idx] = { fn, deps };
    },
  };

  let mounts = 0;
  let unmounts = 0;
  const updates = [];
  const hostRemote = { health: async () => ({ status: 'ok' }) };
  const VuePage = createVuePage({
    React: fakeReact,
    hostRemote,
    actions: {},
    document: doc,
    window: { dispatchEvent() {} },
    importModule: async () => ({
      mountStudioPage(page, el, bridge) {
        mounts += 1;
        assert.equal(typeof bridge.syncWindowCaption, 'function');
        assert.equal(bridge.hostRemote, hostRemote);
        return {
          update(next) { updates.push(next); },
          unmount() { unmounts += 1; },
        };
      },
    }),
  });

  refCursor = 0; effectCursor = 0;
  const tree = VuePage({ page: 'overview', pageProps: { filter: 'all' } });
  assert.equal(tree.props['data-studio-vue-page'], 'overview');
  refs[0].current = { ownerDocument: doc };
  const cleanupMount = effects[0].fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(mounts, 1);
  assert.equal(unmounts, 0);
  assert.equal(headChildren.length, 1);

  refCursor = 0; effectCursor = 0;
  VuePage({ page: 'overview', pageProps: { filter: 'linked' } });
  assert.deepEqual(effects[0].deps, ['overview']);
  effects[1].fn();
  assert.equal(mounts, 1);
  assert.equal(unmounts, 0);
  assert.deepEqual(updates.at(-1)?.pageProps, { filter: 'linked' });

  cleanupMount();
  assert.equal(unmounts, 1);
  assert.equal(headChildren.length, 0);
});

test('built dist/studio-ui emits entry.js and style.css without heavy unused KPC packages or personal paths', async () => {
  const distRoot = resolve(import.meta.dirname, '../dist/studio-ui');
  const entry = await readFile(join(distRoot, 'entry.js'), 'utf8');
  assert.match(entry, /mountStudioPage/);
  assert.match(entry, /studioPinia/);
  const style = await readFile(join(distRoot, 'style.css'), 'utf8');
  assert.match(style, /\.ak-vue-host/);
  const allFiles = [];
  async function walk(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) await walk(full);
      else allFiles.push(full);
    }
  }
  await walk(distRoot);
  for (const file of allFiles) {
    if (!/\.(?:js|mjs|css)$/.test(file)) continue;
    const text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /\/Users\/|file:\/\/\/Users\//, `personal path leaked into ${file}`);
    assert.doesNotMatch(text, /monaco-editor|mxgraphx|cytoscape|mermaid/, `unused heavy KPC dependency bundled into ${file}`);
  }
});
