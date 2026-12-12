import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTls } from './tls.js';

// Throwaway self-signed EC certificate and its key, made only for this test.
const CERT = `-----BEGIN CERTIFICATE-----
MIIBYDCCAQagAwIBAgIUUh0jXcrWOTFL/ak8uATgWxOY4N0wCgYIKoZIzj0EAwIw
FTETMBEGA1UEAwwKcmVudG8tdGVzdDAgFw0yNjEyMTIxMTE4NTBaGA8yMTI2MTEx
ODExMTg1MFowFTETMBEGA1UEAwwKcmVudG8tdGVzdDBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABDJ5UjEfAonj2gY01yxfHWMgxUUdzv7kks5dC0rrB6xealp/O2WC
VWLlXvGOk045q7ofPCV4AQkE587IAvB3szCjMjAwMB0GA1UdDgQWBBRj8nop8LXR
9B28bxzA/KEQ4COXGzAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUC
IQDbXJILlW+viS2J1gzaX64KhwT6AuXB2M9jWXW7W06lvQIgQcdUVyUKFBBYEzOF
q6G9a8zKR1Y0ebKxIqkeZEKPJgk=
-----END CERTIFICATE-----
`;
const KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgw4TWXc6Wq+/qRPyD
/vvMs2xqoKiviJ3DtoI9XnrAENKhRANCAAQyeVIxHwKJ49oGNNcsXx1jIMVFHc7+
5JLOXQtK6wesXmpafztlglVi5V7xjpNOOau6HzwleAEJBOfOyALwd7Mw
-----END PRIVATE KEY-----
`;
// A different key, which does not belong to CERT.
const OTHER_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg4kA725mTAJ7GQkJb
ChcWYdpddSCuTJhazXA3Ox1kCKKhRANCAAR4wyp7g4JqnqX+JCicHGDTjbDeQYZx
OxseUHovEtn3TvjWXctSmZIojWAkcGvahQ8VEGh9/rCszhLC2Jtk0lcw
-----END PRIVATE KEY-----
`;

function writePair(cert: string, key: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rento-tls-'));
  fs.writeFileSync(path.join(dir, 'cert.pem'), cert);
  fs.writeFileSync(path.join(dir, 'key.pem'), key);
  return { TLS_CERT_FILE: path.join(dir, 'cert.pem'), TLS_KEY_FILE: path.join(dir, 'key.pem') };
}

describe('loadTls', () => {
  const quiet = () => {};

  it('stays on plain HTTP when no certificate is configured', () => {
    expect(loadTls({}, quiet)).toBeNull();
    expect(loadTls({ TLS_CERT_FILE: '/x/cert.pem' }, quiet)).toBeNull();
  });

  it('stays on plain HTTP, with a log line, when the configured files are missing', () => {
    const lines: string[] = [];
    expect(loadTls({ TLS_CERT_FILE: '/nope/cert.pem', TLS_KEY_FILE: '/nope/key.pem' }, (m) => lines.push(m))).toBeNull();
    expect(lines[0]).toContain('serving plain HTTP');
  });

  it('loads a certificate with its own key', () => {
    const loaded = loadTls(writePair(CERT, KEY), quiet);
    expect(loaded?.cert.toString()).toBe(CERT);
    expect(loaded?.key.toString()).toBe(KEY);
  });

  it('stays on plain HTTP instead of crashing when the files are broken or do not match', () => {
    const lines: string[] = [];
    expect(loadTls(writePair('not a certificate', KEY), (m) => lines.push(m))).toBeNull();
    expect(loadTls(writePair(CERT, OTHER_KEY), (m) => lines.push(m))).toBeNull();
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.includes('not a usable certificate'))).toBe(true);
  });
});
