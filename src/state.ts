import { Annotation } from '@langchain/langgraph';

export type Source = { id: string; title: string; url: string; text: string };
export type SectionOutline = { id: string; heading: string; goal: string; keyClaims: string[]; sourceIds: string[] };
export type DraftSection = { id: string; heading: string; markdown: string };
export type Claim = { id: string; text: string; sourceIds: string[]; verdict: 'supported' | 'partially_supported' | 'unsupported'; evidenceQuote: string; reason: string; sectionId: string };
export type BlogState = {
  topic: string; brief: { audience: string; tone: string; minWords: number; maxWords: number };
  sources: Source[]; researchNotes: { sourceId: string; fact: string }[];
  outline: { sections: SectionOutline[] }; draft: { sections: DraftSection[] };
  claims: Claim[]; reviewNotes: string[]; revisionCount: number; finalPost: string;
  seo: { title: string; metaDescription: string; slug: string; tags: string[] };
  approval: 'pending' | 'approved' | 'rejected'; runId: string; seedUnsupportedClaim: boolean;
  unresolvedClaims: string[]; autoApprove: boolean;
};
const replace = <T,>() => ({ value: (_previous: T, next: T) => next });
export const StateAnnotation = Annotation.Root({
  topic: Annotation<string>(), brief: Annotation<BlogState['brief']>(),
  sources: Annotation<Source[]>({ reducer: (_, next) => next, default: () => [] }),
  researchNotes: Annotation<BlogState['researchNotes']>({ reducer: (_, next) => next, default: () => [] }),
  outline: Annotation<BlogState['outline']>(), draft: Annotation<BlogState['draft']>({ reducer: (_, next) => next, default: () => ({ sections: [] }) }),
  claims: Annotation<Claim[]>({ reducer: (_, next) => next, default: () => [] }),
  reviewNotes: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  revisionCount: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  finalPost: Annotation<string>({ reducer: (_, next) => next, default: () => '' }),
  seo: Annotation<BlogState['seo']>(), approval: Annotation<'pending' | 'approved' | 'rejected'>(replace<BlogState['approval']>()),
  runId: Annotation<string>(), seedUnsupportedClaim: Annotation<boolean>(replace<boolean>(), { default: () => false }),
  unresolvedClaims: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }), autoApprove: Annotation<boolean>(replace<boolean>(), { default: () => false }),
});
