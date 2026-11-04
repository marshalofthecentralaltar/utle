/**
 * The error the model routes answer with (/api/intent, /api/addressee): a code and a message the
 * client may show; app.ts maps the code to the HTTP status (round 13: the name of the route removed in round 12 is gone).
 */
export type ApiErrorCode = 'bad_request' | 'upstream_unavailable' | 'upstream_rejected' | 'timeout'

export class ApiError extends Error {
  readonly code: ApiErrorCode

  constructor(code: ApiErrorCode, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}
