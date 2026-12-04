import { StateGraph, START, END } from '@langchain/langgraph';
import { research } from './agents/researcher.js';
import { outline } from './agents/outliner.js';
import { prepareDraft, refillShortSections, writeDraft } from './agents/writer.js';
import { removeUnsupportedAtCap, verifyEditedSections } from './agents/removal.js';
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
    .addNode('draft_quality_agent', wrap('draft_quality_agent', 'writer', prepareDraft))
    .addNode('factchecker_agent', wrap('factchecker_agent', 'factchecker', factCheck))
    .addNode('removal_agent', wrap('removal_agent', 'system', removeUnsupportedAtCap))
    .addNode('refill_agent', wrap('refill_agent', 'writer', refillShortSections))
    .addNode('editor_agent', wrap('editor_agent', 'editor', edit))
    .addNode('seo_agent', wrap('seo_agent', 'seo', seo))
    .addEdge(START, 'researcher_agent')
    .addEdge('researcher_agent', 'outliner_agent')
    .addEdge('outliner_agent', 'writer_agent')
    .addEdge('writer_agent', 'draft_quality_agent')
    .addEdge('draft_quality_agent', 'factchecker_agent')
    .addConditionalEdges('factchecker_agent', (s: BlogState) => {
      const failed = s.claims.some((claim) => claim.verdict !== 'supported');
      if (!failed) return 'editor_agent';
      return s.revisionCount <= Number(process.env.MAX_REVISIONS ?? 2) ? 'writer_agent' : 'removal_agent';
    }, { writer_agent: 'writer_agent', removal_agent: 'removal_agent', editor_agent: 'editor_agent' })
    .addEdge('removal_agent', 'refill_agent')
    .addEdge('refill_agent', 'editor_agent')
    .addNode('verify_editor_agent', wrap('verify_editor_agent', 'factchecker', verifyEditedSections))
    .addEdge('editor_agent', 'verify_editor_agent')
    .addEdge('verify_editor_agent', 'seo_agent')
    .addEdge('seo_agent', END);
  return graph.compile();
}
