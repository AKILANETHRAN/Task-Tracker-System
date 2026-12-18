import jwt from 'jsonwebtoken';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error('JWT_SECRET must be configured with at least 16 characters.');
  }
  return secret;
}

/**
 * Sign an access token containing only user ID and role (never sensitive fields).
 */
export function signAuthToken(user) {
  const secret = getJwtSecret();
  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';

  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
    },
    secret,
    { expiresIn }
  );
}

/**
 * Verify and decode an access token.
 */
export function verifyAuthToken(token) {
  const secret = getJwtSecret();
  return jwt.verify(token, secret);
}
