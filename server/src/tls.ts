import fs from 'node:fs';
import tls from 'node:tls';

/**
 * Optional HTTPS on the game port. When TLS_CERT_FILE and TLS_KEY_FILE point at readable
 * PEM files the server speaks HTTPS (and Socket.IO goes over WSS); otherwise it stays on plain
 * HTTP, so a deploy before the certificate exists keeps working, and so does a broken or
 * mismatched certificate (logged), which would otherwise stop the server from starting.
 * See deploy/HTTPS-SELF-SIGNED.md for how the self-signed certificate is made.
 */
export interface TlsFiles {
  key: Buffer;
  cert: Buffer;
  certFile: string;
}

export function loadTls(
  env: NodeJS.ProcessEnv = process.env,
  log: (msg: string) => void = console.log
): TlsFiles | null {
  const certFile = env.TLS_CERT_FILE?.trim();
  const keyFile = env.TLS_KEY_FILE?.trim();
  if (!certFile || !keyFile) return null;
  if (!fs.existsSync(certFile) || !fs.existsSync(keyFile)) {
    log(`[tls] ${certFile} or ${keyFile} not found: serving plain HTTP`);
    return null;
  }
  let files: TlsFiles;
  try {
    files = { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile), certFile };
  } catch (err) {
    log(`[tls] cannot read the certificate files (${(err as Error).message}): serving plain HTTP`);
    return null;
  }
  try {
    tls.createSecureContext({ cert: files.cert, key: files.key });
  } catch (err) {
    log(`[tls] ${certFile} / ${keyFile} are not a usable certificate and key (${(err as Error).message}): serving plain HTTP`);
    return null;
  }
  return files;
}
