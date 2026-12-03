# SourceLoop

A local-first TypeScript CLI that turns a topic into a researched Markdown article using Ollama and a user-provided corpus. No fabricated sources, posts, or run traces are included. `corpus/` contains format instructions only; test fixtures under `tests/fixtures/` are explicitly fake and used only by automated tests.

## Architecture

```mermaid
graph TD
  R[researcher_agent: BM25 passages] --> O[outliner_agent: 4-6 sections]
  O --> W[writer_agent: one section per call]
  W --> F[factchecker_agent: sentence verification]
  F -->|unsupported and revisions remain| W
  F -->|supported; article short| X[expansion_agent: up to two Writer rounds]
  X --> F
  F -->|supported or cap reached| E[editor_agent: one call per section]
  E --> S[seo_agent]
  S --> A{readline approval after graph}
  A -->|approve| P[output/<slug>/post.md]
  A -->|reject| Q[state.json only]
```

LangGraph provides explicit shared state, conditional edges for the checker-to-writer revision loop, and built-in LangSmith tracing when enabled. The interactive approval prompt runs after the graph. `--auto-approve` skips it.

## Model and provider by role

| Role | Provider | Model | Temperature |
|---|---|---|---:|
| Researcher | Ollama | qwen2.5:7b | 0 |
| Outliner | Ollama | qwen2.5:7b | 0 |
| Writer | Ollama | qwen2.5:7b | 0 |
| Fact-checker | Ollama | qwen2.5:7b | 0 |
| Editor | Ollama | qwen2.5:7b | 0 |
| SEO | Ollama | qwen2.5:7b | 0 |

Each role accepts `<ROLE>_MODEL` and `<ROLE>_TEMPERATURE` environment overrides. Optional OpenAI-compatible endpoints use `LLM_BASE_URL` and `LLM_API_KEY`; nothing requires a paid API. Ollama uses `numCtx: 8192`. Zod `^3.25.0` uses the LangChain-compatible v3 API; structured outputs validate and retry once with validation feedback.

## Setup and corpus

Install Node.js 20+ and Ollama, then run `ollama pull qwen2.5:7b` and `npm install`. Copy `.env.example` to `.env` only if you need custom configuration or LangSmith. Add real `.md` or `.txt` articles to `corpus/` with `title` and `url` front matter; see `corpus/README.md`. Or add one with `npm run fetch-source -- <public-url>`. `CORPUS_DIR` can point retrieval at another directory; tests use the fake fixture instead of `corpus/`.

Retrieval chunks article text into roughly 1,200-character passages with overlap and BM25-ranks them. The Researcher proposes 3-5 queries and forwards at most eight passages, no more than three per source, distributing them across at least three sources when available. Full source text remains in shared state for quote validation; model calls receive selected chunks only. Outliner sees research notes and short source titles. Writer and Fact-checker receive section-specific passages.

## Commands

```sh
npm install
npm run typecheck
npm test
npm run fetch-source -- https://your-public-article-url
npm run pipeline -- --topic "Your topic" --audience "Your readers" --words 800-1000 --tone "Clear and practical"
```

Add `--auto-approve` for non-interactive publishing. Without it, SourceLoop asks you not to press keys while generation runs, then accepts only `approve`, `reject`, or `revise` with optional feedback. Empty or invalid responses are re-prompted. If stdin is not a terminal, SourceLoop saves `state.json`, exits non-zero, and prints `No interactive input; rerun with --auto-approve or in a terminal.` `--seed-unsupported-claim` is an explicit fault-injection flag that asks the first Writer call to include an unsourced statistic; label any resulting trace as fault-injected. Do not use the flag in normal publishing. `MAX_REVISIONS` defaults to 2.

## Sentence verification and citation safeguards

The Fact-checker classifies each code-split sentence as factual or non-factual and returns a verdict for each. At most 30% of sentences in a section may be non-factual; additional non-factual classifications are treated as factual. A factual sentence without an inline `[S#]` citation is unsupported. For a cited sentence, the Fact-checker must quote one exact source sentence from that same cited source. Quotes are normalized with Unicode NFKC, bracketed numbered/citation-needed/update markers removed, lowercase conversion, and removal of punctuation and spaces. A non-ellipsis quote must normalize to at least 30 characters. Ellipsis quotes are checked as ordered fragments of at least 25 normalized characters each. A matching quote triggers a second, temperature-zero entailment check that sees only the sentence and quote. If the quote exists only in another source, the sentence is marked unsupported as a wrong-source citation. A quote-guard-only mismatch receives one exact-quote retry before a section goes back to the Writer.

Claims are deduplicated by normalized sentence text within their section. Unresolved claims are computed from the final fact-check pass only. After the configured revision cap, unresolved claims are visibly inserted at the top of their sections by code.

## Expansion and editing

Before editing, if the draft is below `minWords`, an expansion step asks the Writer for up to two rounds, each expanding only the currently shortest section using its selected source passages. The target is `(minWords + maxWords) / 2 / number of sections`. Expansions return to the Fact-checker before editing. The Writer is instructed to cite every factual sentence, avoid advice and unsupported generalizations, and describe RAG exactly as the passages do.

The Editor makes one LLM call per section and returns only that section body. Code assembles all headings as `##`, removes any model-added unverified markers, and strips trailing separators or commentary. The Editor is asked to keep each section within +/-15% of its target; code retains a candidate only if it meets that band, preserves citations, and does not shrink the article below `minWords`. Code inserts `> **Unverified claim:** <claim> (<reason>)` only for unresolved claims after the final fact-check pass. If the finished post is still outside its requested range, the best available version is kept with a warning shown at approval and saved in state/trace.

## Output and observability

`output/<slug>/post.md` is written only on approval; `state.json` captures the final shared state. The Markdown contains YAML front matter, title, edited body, and a References list for cited sources. All Markdown headings use level two. Citation errors are hard failures. On pipeline or citation error, the CLI saves inspectable state and a local trace before exiting.

`traces/<run-id>/events.jsonl` and `trace.md` record graph node, role/model, status, timestamps, duration, input keys, summary, errors, and loop iteration. These directories are not ignored and remain untouched until a real run. Optional LangSmith tracing uses `LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`, and `LANGSMITH_PROJECT`. Local traces always work without a key. Never include API keys in logs or commits. Add a real trace link or screenshots here after your own run; do not make a placeholder trace.

## Retrospective

**TODO — complete after the first real run. No run results are fabricated here.**

## Limitations

BM25 is lexical and depends on a good corpus. Local model speed and quality depend on your computer. HTML extraction in `fetch-source` is lightweight. Read and verify the resulting article yourself before publishing.
