export function tokenClaims(token: string): { exp?: number; email_verified?: boolean } | undefined {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) } catch { return undefined }
}
