# Source corpus

Place real Markdown (`.md`) or text (`.txt`) articles in this directory. Each file needs YAML-style front matter with a title and source URL:

```md
---
title: "Article title"
url: "https://example.org/article"
---

Article text copied from the source.
```

No example article content is included. `npm run fetch-source -- <url>` downloads a public page into this folder.
