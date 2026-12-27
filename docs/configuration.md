# Configuration

> **Package:** `@kiotajs/core`, and a schema library such as Zod (optional)

Settings such as a database URL or a port come from outside the code: usually environment variables, which are strings,
or a settings file, which can hold nested values. Give each feature's settings a `ConfigKey`, which carries their
schema, and register it with `app.config(key)`: as the app starts, before the container is built, kiota reads the
app's config source (`process.env` by default), checks it against the schema and registers the typed result under the
key, so services take it as a dependency like any value. If any setting is wrong, `start` fails with one `ConfigError`
listing every problem of every key, and nothing listens.

## Read settings into the container

The schema is a Standard Schema of the whole source, such as a Zod object, which picks the variables it needs, coerces
them and fills in defaults, or a function that takes the source and returns the settings, throwing when they are
invalid. `new ConfigKey(description, schema)` is a `Token` typed from the schema, so there is no separate type or token
to write. The `config` option of `new Application` replaces `process.env` as the source, so a test passes its settings
there:

```ts
import { z } from 'zod';
import {
  Application,
  ConfigError,
  ConfigKey,
  type Module,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const MailSettings = new ConfigKey(
  'MailSettings',
  z.object({
    SMTP_URL: z.url(),
    MAIL_FROM: z.email().default('noreply@example.com'),
  }),
);

class Mailer {
  readonly settings: { readonly MAIL_FROM: string };
  constructor(settings: { readonly MAIL_FROM: string }) {
    this.settings = settings;
  }
}

const mail: Module = (app) => {
  app.config(MailSettings);
  app.container.class(Mailer, [MailSettings]);
  app.get('/sender', ({ scope }) => scope.get(Mailer).settings.MAIL_FROM);
};

const engine = new TestEngine();
const app = new Application(engine, {
  config: { SMTP_URL: 'smtp://mail.test' },
}).install(mail);
try {
  await app.start();
  console.log((await engine.get('/sender')).body); // noreply@example.com

  const broken = new Application(new TestEngine(), {
    config: { SMTP_URL: 'not a url' },
  }).install(mail);
  const error = await broken.start().catch((e: unknown) => e);
  console.log(error instanceof ConfigError, (error as Error).message);
  // true The configuration is invalid:
  //   SMTP_URL: Invalid URL (Token(MailSettings))
} finally {
  await app.stop();
}
```

The settings are frozen: their plain objects and arrays, all the way down, are copies that can't be changed, so one
service can't change what another sees. Class instances a schema makes, such as a `URL`, are kept as they are.
`app.config` takes only a `ConfigKey`, since the key is what carries the schema and types the settings.

Modules that need the same settings can each call `app.config(MailSettings)`: registering a key again does nothing, so a
module states what it reads without knowing who else does.

## Settings needed before the application

For a setting needed before the app exists, such as the port to listen on, `readConfig(schema)` does the same check on
its own and returns the typed value: `const { PORT } = await readConfig(z.object({ PORT: z.coerce.number().default(3000)
}))`. It takes a `ConfigKey` too, and `{ from }` reads another source than `process.env`. A module reads its settings in
services or hooks, not while it installs, since they are read at `start`. kiota doesn't load `.env` files: Node's
`--env-file` does.

The application's `trustProxy` option can wait for the settings: give it a [function of the
container](requests.md#the-clients-address).

## Structured settings and layered sources

A source holds any values, not only strings, so settings parsed from a JSON file fit as they are. The `config` option
takes a list of sources, merged in order as the app starts: a later source overrides an earlier one, plain objects merge
key by key all the way down, anything else (an array too) is replaced whole, and `undefined` overrides nothing, so an
unset variable keeps the earlier value. A key's `section` reads one top-level key of the merged source, so each module
checks only its own settings, and issue paths start with the section, such as `mail.host`. A missing or empty (`null`)
section is an empty object, so the schema's defaults apply.

```ts
import { z } from 'zod';
import { Application, ConfigKey, type Module } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';

const MailSettings = new ConfigKey(
  'MailSettings',
  z.object({ host: z.string(), port: z.coerce.number().default(25) }),
  { section: 'mail' },
);

const mail: Module = (app) => {
  app.config(MailSettings);
};

// In an app, such as JSON.parse(await readFile('settings.json', 'utf8')).
const fileSettings = { mail: { host: 'localhost', port: 1025 } };

const app = new Application(new TestEngine(), {
  config: [
    fileSettings,
    // Environment variables override the file where they are set.
    { mail: { host: process.env.MAIL_HOST, port: process.env.MAIL_PORT } },
  ],
}).install(mail);
try {
  await app.start();
  console.log(app.container.get(MailSettings)); // { host: 'localhost', port: 1025 }
} finally {
  await app.stop();
}
```

`readConfig(schema, { from, section })` reads the same way, and `mergeConfig(sources)` returns the merged source. A
merge copies `process.env` into a plain object, so names in the copy are case-sensitive, also on Windows, where
`process.env` itself ignores case. Plugins keep taking their settings as typed arguments, such as
`requestTiming({ limit: 100 })`; a config key is for settings that come from outside the code.
