# SourceLoop

A local-first TypeScript CLI that turns a topic into a researched Markdown article using Ollama and a user-provided corpus. No fabricated sources, posts, or run traces are included. `corpus/` contains format instructions only; test fixtures under `tests/fixtures/` are explicitly fake and used only by automated tests.

## Architecture

```mermaid
graph TD
  R[researcher_agent: BM25 passages] --> O[outliner_agent: 4-6 sections]
  O --> W[writer_agent: one section per call]
  W --> D[draft_quality_agent: cross-section deduplication and length control]
  D --> F[factchecker_agent: sentence verification]
  F -->|unsupported and revisions remain| W
  F -->|revision cap reached| U[removal_agent: remove or mark unsupported sentences]
  F -->|supported| E[editor_agent: one call per section]
  U --> RF[refill_agent: one verified refill for short sections]
  RF --> E
  E --> V[verify_editor_agent: recheck changed sentences]
  V --> S[seo_agent]
  S --> D[write post.draft.md + state.json]
  D --> A{readline approval}
  A -->|approve| P[output/<slug>/post.md]
  A -->|reject| Q[keep draft and mark rejected]
  A -->|EOF or input error| R[print approve command and exit 0]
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
npm run approve -- <slug>
```

The pipeline always saves `output/<slug>/post.draft.md` and `state.json` before asking for approval, and prints the draft path. Enter `approve` to copy the draft to `post.md`, `reject` to retain the draft with rejected state, or `revise <feedback>` to save feedback for a later run. If stdin reaches EOF or errors, the pipeline logs the reason to the trace, prints a recovery instruction, and exits successfully without losing the draft. Run `npm run approve -- <slug>` later to review the saved title, word count, removed/unresolved counts, and warnings; that command accepts only `approve` or `reject`. `--auto-approve` publishes immediately after saving the draft. `--seed-unsupported-claim` is an explicit fault-injection flag; do not use it in normal publishing. `MAX_REVISIONS` defaults to 2.

## Sentence verification and citation safeguards

The Fact-checker classifies each code-split sentence as factual or non-factual and returns a verdict for each. At most 30% of sentences in a section may be non-factual; additional non-factual classifications are treated as factual. A factual sentence without an inline citation is unsupported. Citation parsing handles comma/space-separated source IDs in a single bracket and adjacent bracket groups. Sentence splitting keeps citations on either side of the final period with their sentence and cleans spaces before punctuation. For a cited sentence, the Fact-checker must quote one exact source sentence from that same cited source. Quotes are normalized with Unicode NFKC, bracketed citation/numbered/update markers removed, lowercase conversion, and removal of punctuation and spaces. A non-ellipsis quote must normalize to at least 30 characters. Ellipsis quotes are checked as ordered fragments of at least 25 normalized characters each. A matching quote triggers a second, temperature-zero entailment check with the claim sentence, matched quote, and the neighboring source sentences; it decides whether the claim is directly stated or clearly implied and requires the quote to be about the same subject. For RAG topics, code extracts “RAG” and “retrieval-augmented generation” as subject terms; if the claim names RAG, at least one term must occur in the quote or neighboring sentences. Otherwise the claim is unsupported with reason `quote is about a different subject`. If the quote exists only in another source, the sentence is marked unsupported as a wrong-source citation. A quote-guard-only mismatch receives one exact-quote retry.

Before fact-checking, code deletes later exact or near-duplicate sentences, including duplicates within a section, using token-set Jaccard similarity >= 0.6. A section's first sentence must introduce its topic and may not start with “This”, “These”, “Additionally”, or “However”; the Writer is asked once to correct a bad lead-in. Length control then targets `(minWords + maxWords) / 2 / number of sections`, using a +/-15% band; Writer adjustments and code trimming happen before the sentence-level verification loop. The Writer is instructed to paraphrase rather than copy sentences/examples, and not to reproduce direct quotes unless quoted and attributed. For each kept factual sentence, code compares its six-word shingles with the cited source text. If at least half overlap, the Writer is asked once for a paraphrase preserving the same fact and citation; quote guard and entailment run again. A rewrite that still overlaps at least half or fails either check is deleted and reported. The Outliner may create a practical-advice section only when research notes contain statements about when or why to use the technique; otherwise it names only supported content, such as limitations and trade-offs. The Writer must cite only the source stating each fact, never more than two source IDs. After quote matching, each cited source gets its own entailment check; sentence citations are rewritten to only verified sources, with at most two IDs. If none qualifies, the sentence is unsupported. Failed claims are deduplicated by normalized sentence text. After the revision cap, each unsupported sentence is removed and recorded if at least 60 section-body words remain; otherwise it stays in place with an inline code-generated ` [unverified: <short reason>]` marker. The report and approval prompt show unresolved/removed claim details and counts. SEO tags are restricted to words represented in the title or retained section sentences.

## Expansion and editing

After writing, duplicate cleanup and per-section length control run before the first fact-check. Short sections are expanded and long sections shortened using only their section passages; Writer requests are limited, and code trims trailing sentences if shortening still misses the band (never deleting the first sentence). Each section starts with a short lead-in naming its coverage. The total draft is checked against the requested range and the best version is kept with a warning if it still misses. The Fact-checker then checks sentence-level citations, quote matches, and entailment, looping through Writer revisions as needed. If cap removal leaves a section below 60% of its target, one refill call supplies replacement sentences from that section's passages, excludes removed claims, and fact-checks only the new sentences; failures are deleted without another retry.

The Editor makes one LLM call per section and returns only that section body. Code assembles all headings as `##`, removes model-added unverified markers, and strips trailing separators or commentary. The Editor must preserve existing citations; candidate text with new citations is rejected. After editing, only changed sentences receive final citation, quote, and entailment checks. If an edited section introduces a failure, code restores that section's pre-edit text and adds a warning. Retained unresolved sentences keep their code-generated inline ` [unverified: <short reason>]` marker immediately after the sentence; unresolved claims remain listed in the report. Any finished post still outside its requested range is kept with a warning shown at approval and saved in state/trace.

## Output and observability

Before the pipeline requests approval, it saves `output/<slug>/post.draft.md` and `state.json`, prints the draft path, then prompts for a decision. `output/<slug>/post.md` is written only on approval; reject preserves the draft and records `approval: rejected`. If pipeline stdin reaches EOF or errors, the reason is added to the trace and the CLI prints the `npm run approve -- <slug>` recovery instruction with exit code 0. The standalone approval command reads the saved state/draft, reports title, word count, removed/unresolved counts, and warnings, then accepts approve or reject. The Markdown contains YAML front matter, exactly one H1 for the SEO title, H2 section headings, and a References list containing only cited sources. Source IDs in the post and references are renumbered by first appearance; `state.sources` keeps its original IDs. Citation errors are hard failures. On pipeline or citation error, the CLI saves inspectable state and a local trace before exiting.

`traces/<run-id>/events.jsonl` and `trace.md` record graph node, role/model, status, timestamps, duration, input keys, summary, errors, and loop iteration. These directories are not ignored and remain untouched until a real run. Optional LangSmith tracing uses `LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`, and `LANGSMITH_PROJECT`. Local traces always work without a key. Never include API keys in logs or commits. Add a real trace link or screenshots here after your own run; do not make a placeholder trace.

## Retrospective

**TODO — complete after the first real run. No run results are fabricated here.**

## Limitations

BM25 is lexical and depends on a good corpus. Local model speed and quality depend on your computer. HTML extraction in `fetch-source` is lightweight. Read and verify the resulting article yourself before publishing.
