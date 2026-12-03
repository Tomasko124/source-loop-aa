import { Annotation } from '@langchain/langgraph';

export type Source = { id: string; title: string; url: string; text: string };
export type SectionOutline = { id: string; heading: string; goal: string; keyClaims: string[]; sourceIds: string[] };
export type DraftSection = { id: string; heading: string; markdown: string };
export type Claim = { id: string; text: string; sourceIds: string[]; verdict: 'supported' | 'partially_supported' | 'unsupported'; evidenceQuote: string; reason: string; sectionId: string };
export type RemovedClaim = { sectionId: string; sentence: string; reason: string };
export type BlogState = {
  topic: string; brief: { audience: string; tone: string; minWords: number; maxWords: number };
  sources: Source[]; researchNotes: { sourceId: string; fact: string }[];
  outline: { sections: SectionOutline[] }; draft: { sections: DraftSection[] };
  claims: Claim[]; reviewNotes: string[]; revisionCount: number; finalPost: string;
  seo: { title: string; metaDescription: string; slug: string; tags: string[] };
  approval: 'pending' | 'approved' | 'rejected'; runId: string; seedUnsupportedClaim: boolean;
  unresolvedClaims: string[]; autoApprove: boolean; warnings: string[]; expansionRounds: number; expansionComplete: boolean;
  removedClaims: RemovedClaim[]; editorBaseline: DraftSection[]; editedDraft: { sections: DraftSection[] };
};
const lastValue = <T>(fallback: T) => ({ reducer: (_previous: T, next: T) => next, default: (): T => fallback });
export const StateAnnotation = Annotation.Root({
  topic: Annotation<string>(lastValue<string>('')),
  brief: Annotation<BlogState['brief']>(lastValue<BlogState['brief']>({ audience: 'general readers', tone: 'clear', minWords: 800, maxWords: 1000 })),
  sources: Annotation<Source[]>(lastValue<Source[]>([])),
  researchNotes: Annotation<BlogState['researchNotes']>(lastValue<BlogState['researchNotes']>([])),
  outline: Annotation<BlogState['outline']>(lastValue<BlogState['outline']>({ sections: [] })),
  draft: Annotation<BlogState['draft']>(lastValue<BlogState['draft']>({ sections: [] })),
  claims: Annotation<Claim[]>(lastValue<Claim[]>([])),
  reviewNotes: Annotation<string[]>(lastValue<string[]>([])),
  revisionCount: Annotation<number>(lastValue<number>(0)),
  finalPost: Annotation<string>(lastValue<string>('')),
  seo: Annotation<BlogState['seo']>(lastValue<BlogState['seo']>({ title: '', metaDescription: '', slug: '', tags: [] })),
  approval: Annotation<BlogState['approval']>(lastValue<BlogState['approval']>('pending')),
  runId: Annotation<string>(lastValue<string>('')),
  seedUnsupportedClaim: Annotation<boolean>(lastValue<boolean>(false)),
  unresolvedClaims: Annotation<string[]>(lastValue<string[]>([])),
  autoApprove: Annotation<boolean>(lastValue<boolean>(false)),
  warnings: Annotation<string[]>(lastValue<string[]>([])),
  expansionRounds: Annotation<number>(lastValue<number>(0)),
  expansionComplete: Annotation<boolean>(lastValue<boolean>(false)),
  removedClaims: Annotation<RemovedClaim[]>(lastValue<RemovedClaim[]>([])),
  editorBaseline: Annotation<DraftSection[]>(lastValue<DraftSection[]>([])),
  editedDraft: Annotation<{ sections: DraftSection[] }>(lastValue<{ sections: DraftSection[] }>({ sections: [] })),
});
