// Kept only for server/addressee.test.ts and server/intent.test.ts, which import InterpretError from
// here and stay byte-identical until the TESTS lane rewrites them; product code uses ApiError.
export { ApiError as InterpretError } from './apiError.ts'
export type { ApiErrorCode as InterpretErrorCode } from './apiError.ts'
