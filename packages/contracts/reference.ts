export const REFERENCE_TEXT_LIMIT = 24000;
export const REFERENCE_DRAFT_LIMIT = 24000;

export interface ReferenceArticle {
  url: string;
  title: string;
  content: string;
  truncated: boolean;
}

export interface ReferenceDraft {
  title: string;
  body: string;
}
