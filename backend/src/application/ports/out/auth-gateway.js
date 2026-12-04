/**
 * Output port: validate Supabase Auth access tokens.
 * Adapters must not trust client-supplied role claims.
 *
 * @typedef {object} AuthUser
 * @property {string} id
 * @property {string} [email]
 *
 * @typedef {object} AuthGateway
 * @property {(accessToken: string) => Promise<AuthUser|null>} validateAccessToken
 */

export {};
