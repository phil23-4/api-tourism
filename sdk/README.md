# TypeScript types

`schema.d.ts` is generated from the committed OpenAPI document:

```bash
yarn openapi:generate
yarn sdk:generate
```

It exports an interface for every `components.schemas` entry (`User`, `Tour`,
`Review`, `Error`, pagination metadata, and so on). Use it with `fetch` or a
generated client such as `openapi-fetch`; the OpenAPI document is also served at
`GET /v1/openapi.json`.

```ts
import type { Tour, PaginationMeta } from './schema';

type TourPage = {
  status: 'success';
  tour: PaginationMeta & { results: Tour[] };
};
```

Keep `docs/openapi.json` and `sdk/schema.d.ts` in sync with the route and
validation changes; CI checks both generated artifacts.
