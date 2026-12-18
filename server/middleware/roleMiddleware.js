/**
 * Restrict endpoint access to users whose verified SQLite role matches allowedRoles.
 */
export function requireRoles(...allowedRoles) {
  const allowedSet = new Set(allowedRoles);

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required.',
      });
    }

    if (!allowedSet.has(req.user.role)) {
      return res.status(403).json({
        error: `Access denied for role '${req.user.role}'. Required role: ${allowedRoles.join(' or ')}.`,
      });
    }

    return next();
  };
}
