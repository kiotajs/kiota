import { readConfig } from '@kiotajs/core';
import { z } from 'zod';
import { createApp } from './app.ts';

const { PORT } = await readConfig(
  z.object({ PORT: z.coerce.number().default(3000) }),
);

const app = createApp();
await app.start({ port: PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.stop());
}
