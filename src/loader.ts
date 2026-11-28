import type { ProgramAssets, ProgramMeta, ProgressCallback, RuntimeBaseModel, RuntimeManifest } from './types';

const DEFAULT_API_URL = 'https://programasweights.com/api/v1';
const HF_BASE_URL = 'https://huggingface.co';
const HF_PROGRAMS_REPO = 'programasweights/paw-programs';
const ASSET_READY_TIMEOUT_MS = 60_000;
const ASSET_READY_POLL_MS = 2_000;

let configuredApiUrl = DEFAULT_API_URL;

export function setApiUrl(url: string): void {
  configuredApiUrl = url.replace(/\/+$/, '');
}

function buildHFUrl(info: RuntimeBaseModel): string {
  if (info.url) {
    return info.url;
  }
  return `${HF_BASE_URL}/${info.repo}/resolve/main/${info.file}`;
}

function getLegacyRuntimeManifest(interpreter: string): RuntimeManifest | null {
  if (interpreter !== 'gpt2') {
    return null;
  }
  return {
    runtime_id: 'gpt2-q8_0',
    manifest_version: 1,
    display_name: 'GPT-2 124M (Q8_0)',
    interpreter: 'gpt2',
    inference_provider_url: 'http://localhost:9001',
    adapter_format: 'gguf_lora',
    prompt_template: {
      format: 'rendered_text',
      placeholder: '{INPUT_PLACEHOLDER}',
    },
    program_assets: {
      adapter_filename: 'adapter.gguf',
      prefix_cache_required: true,
      prefix_cache_filename: 'prefix_cache.bin',
      prefix_tokens_filename: 'prefix_tokens.json',
    },
    local_sdk: {
      supported: true,
      base_model: {
        provider: 'huggingface',
        repo: 'programasweights/GPT2-GGUF-Q8_0',
        file: 'gpt2-q8_0.gguf',
        url: `${HF_BASE_URL}/programasweights/GPT2-GGUF-Q8_0/resolve/main/gpt2-q8_0.gguf`,
        sha256: null,
      },
      n_ctx: 2048,
    },
    js_sdk: {
      supported: true,
      base_model: {
        provider: 'huggingface',
        repo: 'programasweights/GPT2-GGUF-Q8_0',
        file: 'gpt2-q8_0.gguf',
        url: `${HF_BASE_URL}/programasweights/GPT2-GGUF-Q8_0/resolve/main/gpt2-q8_0.gguf`,
        sha256: null,
      },
      prefix_cache_supported: true,
    },
    capabilities: {
      python_local: true,
      js_browser: true,
    },
  };
}

export function getBaseModelUrl(runtime: RuntimeManifest): string {
  const info = runtime.js_sdk.base_model;
  if (!info) {
    throw new Error(
      `Runtime "${runtime.runtime_id}" is missing a browser base model definition.`
    );
  }
  return buildHFUrl(info);
}

async function fetchProgramMetadata(programId: string, url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load program metadata for "${programId}": ${response.status}`);
  }
  return response.json();
}

async function resolveProgramDirectory(programId: string) {
  const legacy = `${HF_BASE_URL}/${HF_PROGRAMS_REPO}/resolve/main/${programId}`;
  if (await waitForAssetReady(`${legacy}/meta.json`, 'program metadata', true)) {
    return { directory: legacy };
  }

  const programUrl = `${configuredApiUrl}/programs/${encodeURIComponent(programId)}`;
  const detail = await fetchProgramMetadata(programId, programUrl);
  if (detail.id === programId && detail.hf_url === null) {
    return { directory: `${programUrl}/asset`, gatewayDetail: detail };
  }
  const archive = typeof detail.hf_url === 'string' && detail.hf_url.match(
    /^https:\/\/huggingface\.co\/(programasweights\/paw-programs-[0-9]{4})\/resolve\/([0-9a-fA-F]{40})\/([0-9a-f]{16,64})\.paw$/
  );
  if (detail.id !== programId || !archive || archive[3] !== programId) {
    throw new Error(`No numbered archive is available for program "${programId}".`);
  }
  return { directory: `${HF_BASE_URL}/${archive[1]}/resolve/${archive[2]}/${programId}` };
}

export async function getRuntimeManifest(runtimeId: string): Promise<RuntimeManifest> {
  const resp = await fetch(`${configuredApiUrl}/models/runtimes/${encodeURIComponent(runtimeId)}`);
  if (!resp.ok) {
    throw new Error(`Failed to load runtime manifest "${runtimeId}": ${resp.status}`);
  }
  return resp.json();
}

export async function resolveRuntimeManifest(meta: ProgramMeta): Promise<RuntimeManifest> {
  if (meta.runtime?.js_sdk?.base_model || meta.runtime?.js_sdk?.supported) {
    return meta.runtime;
  }

  if (meta.runtime_id) {
    try {
      return await getRuntimeManifest(meta.runtime_id);
    } catch {
      // Fall through to the legacy map for older installed SDKs and bundles.
    }
  }

  const legacy = getLegacyRuntimeManifest(meta.interpreter);
  if (legacy) {
    return legacy;
  }

  throw new Error(
    `Browser inference does not support runtime "${meta.runtime_id || meta.interpreter}".`
  );
}

interface ResolvedProgram {
  program_id: string;
  assets?: { source: 'gateway' | 'huggingface'; base_url: string };
}

function namedProgramDirectory(programId: string, location: NonNullable<ResolvedProgram['assets']>): string {
  if (location.source === 'gateway' && location.base_url === `programs/${programId}/asset/`) {
    return `${configuredApiUrl}/programs/${encodeURIComponent(programId)}/asset`;
  }
  if (location.source === 'huggingface' && typeof location.base_url === 'string') {
    const archive = location.base_url.match(
      /^https:\/\/huggingface\.co\/(?:(?:programasweights|yuntian-deng)\/paw-programs\/resolve\/(?:main|[0-9a-fA-F]{40})|programasweights\/paw-programs-[0-9]{4}\/resolve\/[0-9a-fA-F]{40})\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\/$/
    );
    if (archive && archive[1] === programId) return location.base_url.slice(0, -1);
  }
  throw new Error(`Invalid asset location for program "${programId}".`);
}

export async function resolveSlug(slug: string): Promise<ResolvedProgram> {
  const resp = await fetch(`${configuredApiUrl}/programs/resolve/${encodeURIComponent(slug)}`);
  if (!resp.ok) {
    throw new Error(`Failed to resolve program slug "${slug}": ${resp.status}`);
  }
  const data: ResolvedProgram = await resp.json();
  if (typeof data.program_id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(data.program_id)) {
    throw new Error(`Invalid program ID returned for slug "${slug}".`);
  }
  return data;
}

async function waitForAssetReady(url: string, label: string, optional = false): Promise<boolean> {
  const deadline = Date.now() + ASSET_READY_TIMEOUT_MS;
  let lastStatus = 0;
  while (Date.now() < deadline) {
    const resp = await fetch(url, { method: 'HEAD' });
    lastStatus = resp.status;
    if (resp.status === 202) {
      await new Promise(resolve => setTimeout(resolve, ASSET_READY_POLL_MS));
      continue;
    }
    if (resp.ok) {
      return true;
    }
    if (optional && resp.status === 404) {
      return false;
    }
    throw new Error(`Failed to load ${label}: ${resp.status}`);
  }
  throw new Error(`Timed out waiting for ${label} to be ready (last status: ${lastStatus})`);
}

export async function loadProgramAssets(
  program: string | ResolvedProgram,
  _onProgress?: ProgressCallback
): Promise<ProgramAssets> {
  const { program_id: programId, assets: location } = typeof program === 'string'
    ? { program_id: program, assets: undefined }
    : program;
  const { directory, gatewayDetail } = location === undefined
    ? await resolveProgramDirectory(programId)
    : { directory: namedProgramDirectory(programId, location), gatewayDetail: undefined };
  const assetUrl = (filename: string) => `${directory}/${filename}`;
  const onGateway = gatewayDetail !== undefined || location?.source === 'gateway';
  const metaUrl = onGateway
    ? `${configuredApiUrl}/programs/${encodeURIComponent(programId)}`
    : assetUrl('meta.json');
  const data = gatewayDetail ?? await fetchProgramMetadata(programId, metaUrl);
  if (onGateway && data.id !== programId) {
    throw new Error(`Program metadata does not match "${programId}".`);
  }
  const meta: ProgramMeta = onGateway ? {
    version: data.runtime_manifest_version ?? 4,
    program_id: data.id,
    spec: data.spec,
    examples: data.runtime?.examples ?? data.examples,
    interpreter: data.interpreter,
    compiler_snapshot: data.compiler_snapshot,
    compiler_fingerprint: data.compiler_fingerprint ?? '',
    compiler_kind: data.compiler_kind,
    pseudo_program_strategy: data.pseudo_program_strategy,
    runtime_id: data.runtime_id,
    runtime_manifest_version: data.runtime_manifest_version,
    runtime: data.runtime,
    lora_rank: data.runtime?.adapter?.lora_rank ?? 0,
    lora_alpha: data.runtime?.adapter?.lora_alpha ?? 0,
    prefix_steps: data.prefix_steps ?? 0,
    created_at: data.created_at,
  } : data;
  const runtime = await resolveRuntimeManifest(meta);

  if (!runtime.js_sdk.supported) {
    throw new Error(
      `Browser inference does not support runtime "${runtime.runtime_id}" (${runtime.interpreter}).`
    );
  }

  const hydratedMeta: ProgramMeta = {
    ...meta,
    runtime,
    runtime_id: meta.runtime_id ?? runtime.runtime_id,
    runtime_manifest_version: meta.runtime_manifest_version ?? runtime.manifest_version,
  };

  const adapterUrl = assetUrl(runtime.program_assets.adapter_filename || 'adapter.gguf');
  const promptUrl = assetUrl(
    typeof runtime.prompt_template?.filename === 'string'
      ? runtime.prompt_template.filename
      : 'prompt_template.txt'
  );
  const prefixCacheUrl = runtime.program_assets.prefix_cache_filename
    ? assetUrl(runtime.program_assets.prefix_cache_filename)
    : null;
  const prefixTokensUrl = runtime.program_assets.prefix_tokens_filename
    ? assetUrl(runtime.program_assets.prefix_tokens_filename)
    : null;

  if (onGateway && runtime.program_assets.prefix_cache_required && prefixCacheUrl && prefixTokensUrl) {
    await Promise.all([
      waitForAssetReady(prefixCacheUrl, 'prefix cache'),
      waitForAssetReady(prefixTokensUrl, 'prefix tokens'),
    ]);
  }
  await waitForAssetReady(adapterUrl, 'adapter');
  await waitForAssetReady(promptUrl, 'prompt template');
  const promptResp = await fetch(promptUrl);
  if (!promptResp.ok) {
    throw new Error(`Failed to load prompt template for "${programId}": ${promptResp.status}`);
  }
  const promptTemplate = await promptResp.text();

  return {
    meta: hydratedMeta,
    runtime,
    promptTemplate,
    baseModelUrl: getBaseModelUrl(runtime),
    adapterUrl,
    prefixCacheUrl,
    prefixTokensUrl,
  };
}
