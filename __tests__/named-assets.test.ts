import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import paw from '../src/index';
import type { ProgramAssets } from '../src/types';

const initialized = vi.hoisted(() => vi.fn());
vi.mock('../src/runtime', () => ({
  PawFunction: class {
    constructor(private assets: ProgramAssets) {}
    async init() { initialized(this.assets); }
  },
}));

const id = 'abcdef0123456789abcd';
const slug = 'team/classifier@v1';
const api = 'https://gateway.example/custom/v1';
const lookup = api + '/programs/resolve/' + encodeURIComponent(slug);
const record = api + '/programs/' + id;
const legacy = 'https://huggingface.co/programasweights/paw-programs/resolve/main/';
const pinned = 'https://huggingface.co/programasweights/paw-programs-0002/resolve/' + 'a'.repeat(40) + '/';
const local = 'programs/' + id + '/asset/';
type Location = { source: string; base_url: string };

beforeEach(() => {
  initialized.mockClear();
  paw.configure({ apiUrl: api });
});
afterEach(() => { vi.unstubAllGlobals(); });

function serve(location: Location | undefined, directory: string, metadataUrl: string, pendingOnce?: string) {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === lookup) return Response.json({ slug, program_id: id, assets: location });
    if (url === metadataUrl) {
      if (options?.method === 'HEAD') return new Response();
      const metaId = url === record ? { id } : { program_id: id };
      return Response.json({ ...metaId, interpreter: 'gpt2', spec: 'Classify text.' });
    }
    if (pendingOnce && url === directory + pendingOnce && options?.method === 'HEAD') {
      pendingOnce = undefined;
      return new Response(null, { status: 202 });
    }
    if (options?.method === 'HEAD' &&
        ['adapter.gguf', 'prompt_template.txt', 'prefix_cache.bin', 'prefix_tokens.json'].some(name => url === directory + name)) {
      return new Response();
    }
    if (url === directory + 'prompt_template.txt') return new Response('{INPUT_PLACEHOLDER}');
    throw new Error('Unexpected fetch: ' + url);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it.each([
  ['pinned archive', pinned],
  ['original archive', legacy],
  ['original owner and pinned revision', 'https://huggingface.co/yuntian-deng/paw-programs/resolve/' + 'b'.repeat(40) + '/'],
])('loads a named program from its %s', async (_name, base) => {
  const directory = base + id + '/';
  serve({ source: 'huggingface', base_url: directory }, directory, directory + 'meta.json');
  await paw.function(slug);
  expect(initialized).toHaveBeenCalledWith(expect.objectContaining({
    adapterUrl: directory + 'adapter.gguf',
    prefixCacheUrl: directory + 'prefix_cache.bin',
    prefixTokensUrl: directory + 'prefix_tokens.json',
  }));
});

it('reads gateway details and files under the configured API path', async () => {
  const directory = api + '/' + local;
  const fetch = serve({ source: 'gateway', base_url: local }, directory, record, 'prefix_cache.bin');
  await paw.function(slug);
  const prefixRequests = fetch.mock.calls.filter(([url, opts]) => url === directory + 'prefix_cache.bin' && opts?.method === 'HEAD');
  expect(prefixRequests).toHaveLength(2);
  expect(fetch).toHaveBeenCalledWith(directory + 'prefix_tokens.json', { method: 'HEAD' });
  expect(initialized).toHaveBeenCalledWith(expect.objectContaining({
    meta: expect.objectContaining({ program_id: id, spec: 'Classify text.' }),
    adapterUrl: directory + 'adapter.gguf',
    prefixCacheUrl: directory + 'prefix_cache.bin',
    prefixTokensUrl: directory + 'prefix_tokens.json',
  }));
});

it('accepts an older name lookup that returns just the ID', async () => {
  const directory = legacy + id + '/';
  serve(undefined, directory, directory + 'meta.json');
  await paw.function(slug);
  expect(initialized).toHaveBeenCalledWith(expect.objectContaining({ adapterUrl: directory + 'adapter.gguf' }));
});

it.each([
  { source: 'huggingface', base_url: 'https://elsewhere.example/' + id + '/' },
  { source: 'huggingface', base_url: pinned + '0123456789abcdef/' },
  { source: 'huggingface', base_url: pinned.replace('a'.repeat(40), 'main') + id + '/' },
  { source: 'gateway', base_url: 'programs/0123456789abcdef/asset/' },
])('rejects an inconsistent location before requesting assets: $base_url', async location => {
  const fetch = serve(location, '', '');
  await expect(paw.function(slug)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(initialized).not.toHaveBeenCalled();
});
