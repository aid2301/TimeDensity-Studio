import type {Article, SaveContentResult} from '../../../packages/contracts';
export const EMPTY_DOC = JSON.stringify({type:'doc',content:[{type:'paragraph'}]});
/** Owns one draft, independent of React render closures. Saves are serialized and include edits made while a write is pending. */
export class DraftSession {
  article: Article;
  private revision = 0;
  private savedRevision = 0;
  private pending: Promise<boolean> | null = null;
  constructor(article: Article, private persist: (draft: Article) => Promise<SaveContentResult>, private notify: (state: 'saving'|'saved'|'error', error?: unknown) => void) {
    this.article = {...article, contentJson: article.contentJson || EMPTY_DOC};
  }
  get dirty() { return this.revision !== this.savedRevision; }
  edit(patch: Partial<Pick<Article,'title'|'summary'|'contentJson'>>) { this.article = {...this.article,...patch}; this.revision++; this.notify('saving'); }
  flush(): Promise<boolean> {
    if (this.pending) return this.pending;
    this.pending = this.save().finally(() => { this.pending = null; });
    return this.pending;
  }
  private async save(): Promise<boolean> {
    try {
      while (this.dirty) {
        const revision = this.revision;
        const result = await this.persist({...this.article});
        this.savedRevision = revision;
        // Never replace newer local title/summary/body with an older IPC response.
        this.article = {...result.article, title:this.article.title, summary:this.article.summary, contentJson:this.article.contentJson};
      }
      this.notify('saved'); return true;
    } catch(error) { this.notify('error',error); return false; }
  }
}
