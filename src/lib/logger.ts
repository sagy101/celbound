import { pino, type DestinationStream } from "pino";

const credentials = [
  "token",
  "access_token",
  "refresh_token",
  "etp_rt",
  "password",
  "passphrase",
  "cookie",
  "authorization",
  "APP_PASSPHRASE_HASH",
  "SESSION_SECRET",
  "DATA_ENCRYPTION_KEY",
  "TMDB_API_TOKEN",
  "MAL_CLIENT_ID",
  "Client_ID",
  "Client_Secret",
  "Claude_API_KEY",
  "Myepisodes_KEY",
  "RAILWAY_TOKEN",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
];
const paths = [
  ...credentials.flatMap((name) => [name, `*.${name}`]),
  ...["headers", "req.headers", "res.headers"].flatMap((headers) => [
    `${headers}.authorization`,
    `${headers}["x-api-key"]`,
    `${headers}["X-MAL-CLIENT-ID"]`,
    `${headers}["x-mal-client-id"]`,
    `${headers}.cookie`,
    `${headers}["set-cookie"]`,
  ]),
];

export function createLogger(destination?: DestinationStream) {
  return pino({ name: "celbound", redact: { paths, remove: true } }, destination);
}
