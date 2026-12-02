# SourceLoop

A free, local-first TypeScript CLI that turns a topic into a cited Markdown article. The project includes no fabricated corpus articles, example post, or sample trace: its `corpus/` folder contains format instructions only. Runs require real corpus material you provide.

## Architecture

```mermaid
graph TD
  R[Researcher: BM25 + source facts] --> O[Outliner: 4-6 sections]
  O --> W[Writer: section calls]
  W --> F[Fact-checker: evidence quotes]
  F -->|unsupported and revisions remain| W
  F -->|supported or cap reached| E[Editor: style and word range]
  E --> S[SEO metadata]
  S --> A{Human approval}
  A -->|approve| P[output/<slug>/post.md]
  A -->|reject| X[Save state, no published post]
```

LangGraph is used for an explicit shared-state graph, conditional checker-to-writer edges that implement a real revision loop, and automatic LangSmith tracing when enabled. The approval step uses a readline gate after graph completion; this keeps the CLI resumable without requiring a persistent checkpointer. `--auto-approve` bypasses the gate.

## Roles and models

| Role | Provider (default) | Model (default) | Temperature |
|---|---|---|---:|
| Researcher | Ollama | qwen2.5:7b | 0 |
| Outliner | Ollama | qwen2.5:7b | 0 |
| Writer | Ollama | qwen2.5:7b | 0 |
| Fact-checker | Ollama | qwen2.5:7b | 0 |
| Editor | Ollama | qwen2.5:7b | 0 |
| SEO | Ollama | qwen2.5:7b | 0 |

Each role accepts `<ROLE>_MODEL` and `<ROLE>_TEMPERATURE`; optional OpenAI-compatible support is activated by `LLM_BASE_URL` and `LLM_API_KEY`. Nothing requires a paid service. Ollama runs locally. Zod `^3.25.0` is chosen as LangChain's compatible Zod v3 API; agent structured outputs are schema-validated and retried once with validation feedback.

## Setup

1. Install Node.js 20 or newer and Ollama.
2. Start Ollama and download the free local model: `ollama pull qwen2.5:7b`.
3. Install packages: `npm install`.
4. Copy `.env.example` to `.env` if you want custom settings or LangSmith tracing.
5. Add real articles to `corpus/` (or use `npm run fetch-source -- <url>`).

The corpus starts empty by design. Each `.md` or `.txt` needs front matter `title` and `url`; see `corpus/README.md`. `fetch-source` extracts readable text from a public HTTP(S) page. Optional Tavily web search is not enabled in the baseline build; retrieval is local BM25 and needs no search API.

## Commands

```sh
npm install
npm test
npm run typecheck
npm run fetch-source -- https://example.org/article
npm run pipeline -- --topic "Your topic" --audience "Your readers" --words 800-1000 --tone "Clear and practical"
```

Non-interactive run: append `--auto-approve`. To demonstrate the checker/revision loop, append `--seed-unsupported-claim`; this deliberately instructs the first Writer draft to add an unsourced statistic. The resulting trace is a fault-injection trace and must be labeled as such when shared. Do not use the flag in normal publication runs. `MAX_REVISIONS` defaults to 2. At the cap, unresolved claims are listed in the state/report and marked in the article text; they are never silently presented as verified.

## Output

- `output/<slug>/post.md` is written only after approval.
- `output/<slug>/state.json` is written for every completed gate decision and includes full shared state.
- `traces/<run-id>/events.jsonl` and `trace.md` record every executed graph node, role/model, timestamps, duration, input keys, summary, iteration, and token-usage availability.
- Neither `output/` nor `traces/` is ignored. This repository intentionally contains no example post or run trace; add a real post and trace after your first real run if you want to commit them.

## Observability

Set `LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`, and `LANGSMITH_PROJECT` to enable LangSmith's optional free tier traces. Without a key, local tracing still works. Never share `.env` or API keys. After a real run, paste its LangSmith trace link or screenshots here (do not create a placeholder link or synthetic screenshot). In the trace, inspect the checker-to-writer loop and its iteration count. Clearly state whether `--seed-unsupported-claim` was used.

## Retrospective

**TODO — fill in after the first real run. Do not infer or pre-populate results.**

## Limitations

BM25 retrieval requires relevant documents in your corpus and is lexical rather than semantic. Local-model quality and runtime depend on your hardware. HTML extraction is intentionally lightweight and does not execute scripts or bypass access restrictions. The CLI writes Markdown only after approval; a `revise-with-feedback` response is recorded as a rejection for this initial version and must be incorporated in a subsequent run. Automated verification is not a substitute for human review.
