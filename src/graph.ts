import { StateGraph, START, END } from '@langchain/langgraph';
import { research } from './agents/researcher.js';
import { outline } from './agents/outliner.js';
import { expandDraft, writeDraft, draftWordCount } from './agents/writer.js';
import { factCheck } from './agents/factchecker.js';
import { edit } from './agents/editor.js';
import { seo } from './agents/seo.js';
import { StateAnnotation, type BlogState } from './state.js';
import { LocalTrace, traced } from './trace.js';

export function buildGraph(trace: LocalTrace) {
  const wrap = (name: string, role: Parameters<typeof traced>[2], fn: (s: BlogState) => Promise<Partial<BlogState>>) => async (s: BlogState) =>
    traced(trace, name, role, s as unknown as Record<string, unknown>, s.revisionCount, () => fn(s));
  const graph = new StateGraph(StateAnnotation)
    .addNode('researcher_agent', wrap('researcher_agent', 'researcher', research))
    .addNode('outliner_agent', wrap('outliner_agent', 'outliner', outline))
    .addNode('writer_agent', wrap('writer_agent', 'writer', writeDraft))
    .addNode('expansion_agent', wrap('expansion_agent', 'writer', expandDraft))
    .addNode('factchecker_agent', wrap('factchecker_agent', 'factchecker', factCheck))
    .addNode('editor_agent', wrap('editor_agent', 'editor', edit))
    .addNode('seo_agent', wrap('seo_agent', 'seo', seo))
    .addEdge(START, 'researcher_agent')
    .addEdge('researcher_agent', 'outliner_agent')
    .addEdge('outliner_agent', 'writer_agent')
    .addEdge('writer_agent', 'factchecker_agent')
    .addConditionalEdges('factchecker_agent', (s: BlogState) => {
      const failed = s.claims.some((claim) => claim.verdict !== 'supported');
      if (failed) return s.revisionCount <= Number(process.env.MAX_REVISIONS ?? 2) ? 'writer_agent' : 'editor_agent';
      return !s.expansionComplete && draftWordCount(s.draft.sections) < s.brief.minWords ? 'expansion_agent' : 'editor_agent';
    }, { writer_agent: 'writer_agent', expansion_agent: 'expansion_agent', editor_agent: 'editor_agent' })
    .addEdge('expansion_agent', 'factchecker_agent')
    .addEdge('editor_agent', 'seo_agent')
    .addEdge('seo_agent', END);
  return graph.compile();
}
