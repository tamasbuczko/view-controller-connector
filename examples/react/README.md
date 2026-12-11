# React stub

Copy `VccEmbedSession.tsx` into your app. Depends on `@vcc/core` (workspace or npm).

```tsx
import { VccEmbedSession } from "./VccEmbedSession";

const config = { /* same catalog as docs/quickstart.md */ };

<VccEmbedSession
  role="view"
  sessionCode="ABC123"
  config={config}
  onMessage={(name, payload) => console.log(name, payload)}
/>
```

Build core first: `pnpm --filter @vcc/core build`.