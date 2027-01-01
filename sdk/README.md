# TypeScript SDK

All files here are generated from the committed OpenAPI document
(`docs/openapi.json`). Do not edit them by hand.

| File | Purpose |
| --- | --- |
| `schema.d.ts` | TypeScript types for every `components.schemas` entry |
| `client.ts` | Dependency-free typed fetch client with one method per OpenAPI operation |
| `index.ts` | Barrel export of the types and client |
| `tsconfig.json` | Configuration used by `yarn sdk:typecheck` |

```bash
yarn openapi:generate   # write docs/openapi.json from routes, validations, and YAML docs
yarn sdk:generate       # write sdk/schema.d.ts, sdk/client.ts, and sdk/index.ts
yarn sdk:typecheck      # type-check the generated client
```

`yarn sdk:typecheck` uses the TypeScript compiler from `infra/node_modules`
(run `npm ci` in `infra/`) or from a root `typescript` install.

CI regenerates the artifacts and fails on drift, so run these after changing
routes, validations, or docs.

## Usage

```ts
import { createClient, ApiClientError } from './sdk';

const client = createClient({
  baseUrl: 'https://api.example.com/v1', // defaults to the OpenAPI server URL
  accessToken: () => process.env.API_TOKEN, // or pass a string / async function
});

const tours = await client.getTours({
  query: { limit: 10, page: 1, ratingsAverage: { gte: 4 } },
});

try {
  await client.postAuthLogin({ body: { email: 'tendai@example.com', password: '...' } });
} catch (error) {
  if (error instanceof ApiClientError) {
    console.error(error.status, error.code, error.message, error.details);
  }
}
```

- Method names come from the HTTP method and path (`GET /tours` → `getTours`,
  `GET /tours/{tourId}` → `getToursByTourId`, `POST /auth/login` →
  `postAuthLogin`). Every method has generated `<Method>Request` and
  `<Method>Response` types in `client.ts`.
- Query values are serialized by shape: nested objects become `key[sub]`
  (`ratingsAverage[gte]=4`) and arrays become repeated `key[]` values. `Date`
  values are sent as ISO strings; `null` and `undefined` are omitted.
- Operations documented as `multipart/form-data` automatically build a
  `FormData` body; binary fields accept a `Blob`. The one
  `application/x-www-form-urlencoded` operation uses `URLSearchParams`; all
  other bodies are JSON.
- Non-2xx responses throw `ApiClientError` with `status`, `code` (the API
  `errorCode`), `message`, optional `details`, and the raw response `body`. It
  understands both the `/v1` error body and the `/v2` normalized error
  envelope. `204 No Content` resolves to `undefined`.
- `client.request<T>(method, path, { path, query, headers, body, mediaType })`
  is the generic escape hatch for endpoints or response shapes you type
  yourself.

The generated method types describe the `/v1` responses documented by the
OpenAPI spec. To consume `/v2` (the normalized `{ status, data, meta }`
envelope), create the client with a `baseUrl` ending in `/v2` and use
`client.request<T>()` with your own envelope type, or unwrap the normalized
payload before use.

The client has no runtime dependencies; it uses global `fetch`, `FormData`,
`Blob`, and `URLSearchParams` (Node 18+ or a browser).
