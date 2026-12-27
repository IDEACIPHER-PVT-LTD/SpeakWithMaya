/** Baseline response headers for an API that is never framed and serves no HTML app. */
export function securityHeaders(_req: any, res: any, next: () => void): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.removeHeader('X-Powered-By');
  next();
}
