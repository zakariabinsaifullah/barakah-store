/** A business rule was broken. `code` maps to the i18n key `errors.<code>`. */
export class RepoError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'RepoError';
  }
}
