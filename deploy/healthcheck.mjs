// Docker HEALTHCHECK. The server speaks HTTPS when a certificate is installed and plain HTTP
// otherwise, so try both; the certificate is self-signed, so it is not verified here.
import http from 'node:http';
import https from 'node:https';

const port = process.env.PORT || 3001;

function probe(lib, scheme) {
  return new Promise((resolve) => {
    const req = lib.get(`${scheme}://127.0.0.1:${port}/healthz`, { rejectUnauthorized: false, timeout: 3000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

process.exit((await probe(https, 'https')) || (await probe(http, 'http')) ? 0 : 1);
