import { createServer, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import type pg from 'pg';

/**
 * A self-signed certificate for 127.0.0.1 (valid to 2126), test-only: no CA
 * signed it, so a client that verifies refuses it unless it is given as the
 * root (sslrootcert).
 */
export const STAND_IN_CERT = `-----BEGIN CERTIFICATE-----
MIICNTCCAdqgAwIBAgIJAJVBtLE/81bTMAoGCCqGSM49BAMCMBoxGDAWBgNVBAMM
D3BnLXRscy1zdGFuZC1pbjAgFw0yNjExMjMwMjQ0MTNaGA8yMTI2MTAzMDAyNDQx
M1owGjEYMBYGA1UEAwwPcGctdGxzLXN0YW5kLWluMIIBSzCCAQMGByqGSM49AgEw
gfcCAQEwLAYHKoZIzj0BAQIhAP////8AAAABAAAAAAAAAAAAAAAA////////////
////MFsEIP////8AAAABAAAAAAAAAAAAAAAA///////////////8BCBaxjXYqjqT
57PrvVV2mIa8ZR0GsMxTsPY7zjw+J9JgSwMVAMSdNgiG5wSTamZ44ROdJreBn36Q
BEEEaxfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpZP40Li/hp/m47n60p8
D54WK84zV2sxXs7LtkBoN79R9QIhAP////8AAAAA//////////+85vqtpxeehPO5
ysL8YyVRAgEBA0IABI5VhBMpCWVhyuRgeFayemff8loxNFoqGvQH9f5qgu4Gsi99
iP5dJ2VqTTRrGFgtxHdZD3jWRl0MCqkFBjkb+DGjEzARMA8GA1UdEQQIMAaHBH8A
AAEwCgYIKoZIzj0EAwIDSQAwRgIhAM3VnsWMwob6TqDZ2w6naeVBbgJF5FNN4+fG
LpIbbqNpAiEA1kSDQ6RFIH3PR5GvOyrdZPIIsOfVclosVbKomve7q0k=
-----END CERTIFICATE-----
`;

const STAND_IN_KEY = `-----BEGIN PRIVATE KEY-----
MIIBeQIBADCCAQMGByqGSM49AgEwgfcCAQEwLAYHKoZIzj0BAQIhAP////8AAAAB
AAAAAAAAAAAAAAAA////////////////MFsEIP////8AAAABAAAAAAAAAAAAAAAA
///////////////8BCBaxjXYqjqT57PrvVV2mIa8ZR0GsMxTsPY7zjw+J9JgSwMV
AMSdNgiG5wSTamZ44ROdJreBn36QBEEEaxfR8uEsQkf4vOblY6RA8ncDfYEt6zOg
9KE5RdiYwpZP40Li/hp/m47n60p8D54WK84zV2sxXs7LtkBoN79R9QIhAP////8A
AAAA//////////+85vqtpxeehPO5ysL8YyVRAgEBBG0wawIBAQQgOG2GfSHrOtjZ
5OrsBMHOxi+d8jEzn5UuX1mmYu0V6mGhRANCAASOVYQTKQllYcrkYHhWsnpn3/Ja
MTRaKhr0B/X+aoLuBrIvfYj+XSdlak00axhYLcR3WQ941kZdDAqpBQY5G/gx
-----END PRIVATE KEY-----
`;

/** What a pg client did on the wire: asked for TLS, sent its StartupMessage over TLS, and the error it reported, if any. */
export type TlsOutcome = { asked: boolean; encrypted: boolean; error: string | null };

const SSL_REQUEST_CODE = 80877103;

/**
 * Connects a client built from `configFor(port)` to a local stand-in on
 * 127.0.0.1:`port` that answers pg's SSLRequest with 'S' and STAND_IN_CERT,
 * and reports what happened. The stand-in refuses the sign-in once it has the
 * StartupMessage, so `error` is pg's own refusal of the certificate, or the
 * stand-in's sign-in error when the client got that far.
 */
export async function tlsOutcome(Client: typeof pg.Client, configFor: (port: number) => pg.ClientConfig): Promise<TlsOutcome> {
  const seen = { asked: false, encrypted: false };
  const server = createServer((socket) => answer(socket, seen));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  let error: string | null = null;
  try {
    const client = new Client({ ...configFor(port), connectionTimeoutMillis: 5_000 });
    client.on('error', () => {});
    await client.connect().then(
      () => client.end(),
      (e: Error) => {
        error = e.message;
      },
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  return { ...seen, error };
}

function answer(socket: Socket, seen: { asked: boolean; encrypted: boolean }): void {
  socket.on('error', () => {});
  socket.once('data', (first) => {
    if (first.length >= 8 && first.readInt32BE(0) === 8 && first.readInt32BE(4) === SSL_REQUEST_CODE) {
      seen.asked = true;
      socket.write('S');
      const secure = new TLSSocket(socket, { isServer: true, cert: STAND_IN_CERT, key: STAND_IN_KEY });
      secure.on('error', () => {});
      secure.once('data', () => {
        seen.encrypted = true;
        refuseSignIn(secure);
      });
      return;
    }
    refuseSignIn(socket);
  });
}

function refuseSignIn(socket: Socket): void {
  const fields = Buffer.from('SFATAL\0C28P01\0Mstand-in refuses every sign-in\0\0');
  const error = Buffer.alloc(5);
  error.write('E');
  error.writeInt32BE(4 + fields.length, 1);
  socket.end(Buffer.concat([error, fields]));
}
