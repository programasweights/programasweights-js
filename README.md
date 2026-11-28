# @programasweights/web

Run [PAW (Programs as Weights)](https://programasweights.com) neural programs directly in the browser. No custom server required for inference.

PAW compiles natural language specifications into tiny neural programs. This SDK runs them client-side via WebAssembly, using a shared GPT-2 base model (134 MB, cached after first load) and per-program assets (~12 MB total: ~5 MB LoRA adapter + ~7 MB prefix cache).

## Quick Start

```bash
npm install @programasweights/web
```

In your browser app, import the SDK through your bundler.

```js
import paw from '@programasweights/web';

const triage = await paw.function('email-triage-browser');
const email = 'FYI: Here is the monthly department newsletter. No action is needed.';
console.log(await triage(email)); // "WAIT"
```

## Usage

```typescript
import paw from '@programasweights/web';

// Load by name
const triage = await paw.function('email-triage-browser');

// Or load the same program by ID
// const triage = await paw.function('f9f2933135c89d3c33d7');

// Run inference
const result = await triage('Check this urgent message');

// Limit output length (default: generates until EOS or context limit)
const short = await triage('Check this', 10);

// Show download progress
const fn2 = await paw.function('email-triage-browser', {
  onProgress: ({ loaded, total, stage }) => {
    console.log(`${stage}: ${Math.round(loaded/total*100)}%`);
  },
});

// Clean up adapter (base model stays cached)
await fn2.free();
```

## How It Works

1. **First call**: downloads the GPT-2 Q8_0 base model (~134 MB) and caches it in IndexedDB
2. **Per program**: downloads the program assets (~12 MB total: ~5 MB LoRA adapter + ~7 MB prefix cache)
3. **Inference**: runs entirely in the browser via WebAssembly (llama.cpp compiled to WASM)
4. **Subsequent visits**: base model loads from cache instantly

Multiple programs share one cached base model. Loading a second program is just a ~12 MB download.

- **By name**, the SDK asks PAW for the program ID and where to download its files, either from PAW or from Hugging Face.
- **By ID**, the SDK first checks `programasweights/paw-programs` on Hugging Face. If the program is absent there, PAW serves its files or points the SDK to the exact revision in another Hugging Face repository.

You can load a newly compiled browser-compatible program directly from PAW before it reaches Hugging Face. If PAW is still preparing the browser files, the SDK retries automatically.

## API Reference

### `paw.function(slugOrId, options?)`

Loads a PAW program and returns a callable function.

**Parameters:**
- `slugOrId` — Program slug (for example `"email-triage-browser"`) or program ID hash
- `options.onProgress` — Callback for download progress: `({ loaded, total, stage }) => void`
- `options.maxTokens` — Default max output tokens (default: unlimited, runs until EOS or context limit)
- `options.temperature` — Sampling temperature, 0 = greedy (default: 0)

**Returns:** `Promise<PawCallable>` — an async callable with per-call options

```typescript
const fn = await paw.function('email-triage-browser');

// Default: generates until EOS or context limit
const result = await fn('Urgent: server is down!');

// Override max tokens per call
const short = await fn('Urgent: server is down!', 5);
```

The returned callable also has:
- `.free()` — releases the LoRA adapter (base model stays cached)
- `.spec` — the program's original specification
- `.programId` — the program's content-addressable ID
- `.interpreter` — the interpreter name

### `paw.configure(config)`

Set global configuration.

```typescript
paw.configure({
  apiUrl: 'https://your-server.com/api/v1',  // PAW API base URL
});
```

## Browser Compatibility

| Feature | Support | Notes |
|---------|---------|-------|
| WASM SIMD | ~95% | Required for inference |
| Multi-threaded WASM | ~85% | Faster inference, requires COOP/COEP headers |
| Single-threaded fallback | ~95% | Automatic when multi-thread unavailable |

### Enabling Multi-threaded Mode

For best performance, add these response headers to your web server:

```
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

## Performance

Expected performance for GPT-2 124M on modern hardware:

| Metric | Single-thread | Multi-thread |
|--------|--------------|--------------|
| Model load (cached) | ~2s | ~1s |
| LoRA apply | ~200ms | ~200ms |
| Tokens/sec | ~5-15 | ~15-40 |

## Citation

If you use Program-as-Weights in your research, please cite the [Program-as-Weights paper](https://arxiv.org/abs/2607.02512). If you use the training-based compiler, please also cite [Compile by Training](https://aclanthology.org/2026.emnlp-demos.78/).

**[Program-as-Weights: A Programming Paradigm for Fuzzy Functions](https://arxiv.org/abs/2607.02512)**

NeurIPS 2026 · [Preprint](https://arxiv.org/abs/2607.02512)

```bibtex
@inproceedings{zhang2026programasweights,
  title = {{Program-as-Weights: A Programming Paradigm for Fuzzy Functions}},
  author = {Zhang, Wentao and Hotsko, Liliana and Kim, Woojeong and Nie, Pengyu and Shieber, Stuart and Deng, Yuntian},
  booktitle = {The Fortieth Annual Conference on Neural Information Processing Systems},
  year = {2026},
  url = {https://arxiv.org/abs/2607.02512}
}
```

**[Compile by Training: Turning Natural-Language Specifications into Local Neural Functions](https://aclanthology.org/2026.emnlp-demos.78/)**

EMNLP 2026 System Demonstrations · [Preprint](https://arxiv.org/abs/2609.04199)

```bibtex
@inproceedings{deng-etal-2026-compile,
  title = {{Compile by Training: Turning Natural-Language Specifications into Local Neural Functions}},
  author = {Deng, Yuntian and Nie, Pengyu and Shieber, Stuart},
  editor = {Agrawal, Sweta and Abad, Alberto},
  booktitle = {Proceedings of the 2026 Conference on Empirical Methods in Natural Language Processing: System Demonstrations},
  month = oct,
  year = {2026},
  address = {Budapest, Hungary},
  publisher = {Association for Computational Linguistics},
  url = {https://aclanthology.org/2026.emnlp-demos.78/},
  doi = {10.18653/2026.emnlp-demos.78},
  pages = {830--839},
  ISBN = {979-8-89176-461-3}
}
```
