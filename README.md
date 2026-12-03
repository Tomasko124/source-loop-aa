# SourceLoop

A local-first TypeScript CLI that turns a topic into a researched Markdown article using Ollama and a user-provided corpus. No fabricated sources, posts, or run traces are included. `corpus/` contains format instructions only; test fixtures under `tests/fixtures/` are explicitly fake and are used only in automated tests.

## Architecture

```mermaid
graph TD
  R[researcher_agent: BM25 passages] --> O[outliner_agent: 4-6 sections]
  O --> W[writer_agent: one section per call]
  W --> F[factchecker_agent: cited evidence]
  F -->|unsupported and revisions remain| W
  F -->|supported or revision cap reached| E[editor_agent: style, markers and length]
  E --> S[seo_agent]
  S --> A{readline approval after graph}
  A -->|approve| P[output/<slug>/post.md]
  A -->|reject| X[state.json only]
```

LangGraph provides explicit shared state, conditional edges for a true checker-to-writer revision loop, and built-in LangSmith tracing when enabled. The approval prompt intentionally runs after the graph through readline. `--auto-approve` skips it.

## Model and provider by role

| Role | Provider | Model | Temperature |
|---|---|---|---:|
| Researcher | Ollama | qwen2.5:7b | 0 |
| Outliner | Ollama | qwen2.5:7b | 0 |
| Writer | Ollama | qwen2.5:7b | 0 |
| Fact-checker | Ollama | qwen2.5:7b | 0 |
| Editor | Ollama | qwen2.5:7b | 0 |
| SEO | Ollama | qwen2.5:7b | 0 |

Each role accepts `<ROLE>_MODEL` and `<ROLE>_TEMPERATURE` environment overrides. Optional OpenAI-compatible endpoints use `LLM_BASE_URL` and `LLM_API_KEY`; nothing requires a paid API. Ollama uses `numCtx: 8192`. Zod `^3.25.0` is used with the LangChain-compatible v3 API; each structured agent output validates and retries once with the validation error.

## Setup and corpus

Install Node.js 20+ and Ollama, then run `ollama pull qwen2.5:7b` and `npm install`. Copy `.env.example` to `.env` only if you need custom configuration or LangSmith. Add real `.md` or `.txt` articles to `corpus/` with `title` and `url` front matter; see `corpus/README.md`. Or add one with `npm run fetch-source -- <public-url>`. `CORPUS_DIR` can point retrieval at another directory (tests use the fake fixture instead of `corpus/`).

Retrieval chunks article text into roughly 1,200-character passages with overlap and BM25-ranks them. The Researcher proposes 3-5 queries and sends at most eight ranked passages onward, with no more than three passages from a source; it distributes selections across at least three distinct sources when those are available. Full source text remains in shared state for the evidence guard; model calls receive only selected chunks. Outliner sees only research notes and short source titles. Writer and Fact-checker receive section-specific passages.

The evidence guard normalizes text with Unicode NFKC, strips bracketed numbered/citation-needed/update markers, lowercases, and removes punctuation and spacing. A non-ellipsis quote must normalize to at least 30 letters/digits and appear inside one of the cited sources. An ellipsis quote is checked as ordered normalized fragments, each at least 25 characters. The Fact-checker is directed to copy exact individual sentences without bracket markers; a quote-guard-only mismatch receives one exact-quote retry before a section is sent back to the Writer. Claims are deduplicated by normalized text within each section, and unresolved reporting reflects only the final fact-check pass.

## Commands

```sh
npm install
npm run typecheck
npm test
npm run fetch-source -- https://your-public-article-url
npm run pipeline -- --topic "Your topic" --audience "Your readers" --words 800-1000 --tone "Clear and practical"
```

Add `--auto-approve` for non-interactive publishing. Without it, the CLI prints a note not to press keys during generation, then accepts only `approve`, `reject`, or `revise` with optional feedback; empty or invalid input is re-prompted. When stdin is not a terminal, the pipeline saves `state.json`, exits non-zero, and says to rerun with `--auto-approve` or in a terminal. `--seed-unsupported-claim` is an explicit fault-injection flag that asks the first Writer call to include an unsourced statistic; its trace must be described as fault-injected. Do not use it for normal publishing. `MAX_REVISIONS` defaults to 2.

## Unresolved claims and length warnings

The Fact-checker can return a draft to the Writer, and the Writer rewrites only the section(s) with unsupported or partially supported claims. If a claim remains unresolved after the configured revision cap, a visible line is inserted at the start of that section: `> **Unverified claim:** <claim text> (<reason>)`. The Editor is instructed to preserve these lines, and a deterministic guard re-inserts any it drops. The unresolved-claim report appears in the CLI pre-approval report and is saved in `state.json`.

The Editor makes one feedback retry for an out-of-range word count. If the range is still missed, the best version is retained; a warning is recorded in state and shown at approval. Citation errors are hard failures. On any pipeline or citation error, the CLI saves `output/<slug-or-runId>/state.json` and its trace before exiting.

## Output and tracing

`output/<slug>/post.md` is written only on approval; `state.json` captures the final shared state. The Markdown contains YAML front matter, a title, edited body, and a References list with exactly the cited sources. `traces/<run-id>/events.jsonl` and `trace.md` record graph node, role/model, status, timestamps, duration, input keys, summary, errors, and loop iteration. These directories are not ignored and remain empty until real runs.

Optional LangSmith tracing uses `LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`, and `LANGSMITH_PROJECT`. Local traces always work without a key. Never include API keys in logs or commits. Add a real trace link or screenshots here after your own run; do not make a placeholder trace.

## Retrospective

**TODO — complete after the first real run. No run results are fabricated here.**

## Limitations

BM25 is lexical and depends on a good corpus. Local model speed and quality depend on your computer. HTML extraction in `fetch-source` is lightweight. Read and verify the resulting article yourself before publishing.
