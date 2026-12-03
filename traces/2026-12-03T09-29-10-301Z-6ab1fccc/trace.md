# Pipeline trace



## researcher_agent (researcher) — ok
- Model: qwen2.5:7b
- Start: 2026-12-03T09:29:10.323Z
- End: 2026-12-03T09:33:49.432Z
- Duration: 279109 ms
- Input keys: topic, brief, sources, researchNotes, outline, draft, claims, reviewNotes, revisionCount, finalPost, seo, approval, runId, seedUnsupportedClaim, unresolvedClaims, autoApprove, warnings, expansionRounds, expansionComplete
- Iteration: 0
- Output: {"sources":[{"id":"S1","title":"Vector database - Wikipedia","url":"https://en.wikipedia.org/wiki/Vector_database","text":"Vector database - Wikipedia \n\n Jump to content \n\n From Wikipedia, the free encyclopedia \n\n Type of database that uses vectors to represent other data \n Part of a series o
- Error: none
- Token usage: unavailable

## outliner_agent (outliner) — ok
- Model: qwen2.5:7b
- Start: 2026-12-03T09:33:49.453Z
- End: 2026-12-03T10:28:49.529Z
- Duration: 3300076 ms
- Input keys: topic, brief, sources, researchNotes, outline, draft, claims, reviewNotes, revisionCount, finalPost, seo, approval, runId, seedUnsupportedClaim, unresolvedClaims, autoApprove, warnings, expansionRounds, expansionComplete
- Iteration: 0
- Output: {"outline":{"sections":[{"id":"s1","heading":"Introduction to Retrieval-Augmented Generation (RAG)","goal":"Define RAG and its relevance to software developers new to LLMs.","keyClaims":["RAG is a method to improve domain-specific responses of large language models."],"sourceIds":["S1","S2","S3","S4
- Error: none
- Token usage: unavailable