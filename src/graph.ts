import { StateGraph, START, END } from '@langchain/langgraph';
import { research } from './agents/researcher.js';
import { outline } from './agents/outliner.js';
import { writeDraft } from './agents/writer.js';
import { factCheck } from './agents/factchecker.js';
import { edit } from './agents/editor.js';
import { seo } from './agents/seo.js';
import { StateAnnotation, type BlogState } from './state.js';
import { LocalTrace, traced } from './trace.js';
import { roleConfig } from './config.js';

export function buildGraph(trace: LocalTrace) {
  const wrap = (name: string, role: Parameters<typeof traced>[2], fn: (s: BlogState) => Promise<Partial<BlogState>>) => async (s: BlogState) => {
    const result = await traced(trace, name, role, s as unknown as Record<string, unknown>, s.revisionCount, () => fn(s));
    return result;
  };
  const graph = new StateGraph(StateAnnotation)
    .addNode('researcher', wrap('researcher', 'researcher', research))
    .addNode('outliner', wrap('outliner', 'outliner', outline))
    .addNode('writer', wrap('writer', 'writer', writeDraft))
    .addNode('factchecker', wrap('factchecker', 'factchecker', factCheck))
    .addNode('editor', wrap('editor', 'editor', edit))
    .addNode('seo', wrap('seo', 'seo', seo))
    .addEdge(START, 'researcher').addEdge('researcher', 'outliner').addEdge('outliner', 'writer').addEdge('writer', 'factchecker')
    .addConditionalEdges('factchecker', (s: BlogState) => {
      const failed = s.claims.some((c) => c.verdict !== 'supported');
      return failed && s.revisionCount <= Number(process.env.MAX_REVISIONS ?? 2) ? 'writer' : 'editor';
    }, { writer: 'writer', editor: 'editor' })
    .addEdge('editor', 'seo').addEdge('seo', END);
  return graph.compile();
}
