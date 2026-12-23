import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Container,
  NotRegisteredError,
  RegistrationError,
  Token,
  ContainerBuildError,
} from '../../src/index.js';
import { key } from '../keys.js';

interface MailerOptions {
  readonly host: string;
}
const Options = new Token<MailerOptions>('MailerOptions');
const Greeting = new Token<string>('Greeting');

class Mailer {
  constructor(readonly options: MailerOptions) {}
}

class Signup {
  constructor(
    readonly mailer: Mailer,
    readonly greeting: string,
  ) {}
}

abstract class Notifier {
  abstract readonly mailer: Mailer;
}

class MailNotifier extends Notifier {
  constructor(readonly mailer: Mailer) {
    super();
  }
}

const failuresOf = async (
  container: Container,
  options?: Parameters<Container['build']>[0],
): Promise<unknown[]> => {
  const error = await container.build(options).then(
    () => undefined,
    (e: unknown) => e,
  );
  return error instanceof ContainerBuildError
    ? error.failures.map(({ error: e }) => e)
    : [];
};

describe('class with dependencies', () => {
  it('builds the class with the services its keys name, in order', () => {
    const container = new Container()
      .value(Options, { host: 'smtp.local' })
      .value(Greeting, 'hi')
      .class(Mailer, [Options])
      .class(Signup, [Mailer, Greeting]);
    const signup = container.get(Signup);
    expect(signup.mailer).toBe(container.get(Mailer));
    expect(signup.mailer.options.host).toBe('smtp.local');
    expect(signup.greeting).toBe('hi');
  });

  it('registers under another key, with options', async () => {
    const container = new Container()
      .value(Options, { host: 'smtp.local' })
      .class(Mailer, [Options], { lifetime: 'transient' })
      .class(Notifier, MailNotifier, [Mailer], { lifetime: 'scoped' });
    await using scope = container.createScope();
    expect(scope.get(Notifier)).toBeInstanceOf(MailNotifier);
    expect(scope.get(Notifier)).toBe(scope.get(Notifier));
    expect(container.get(Mailer)).not.toBe(container.get(Mailer));
  });

  it('types each key by its constructor parameter', () => {
    // Type checks only: never run.
    const check = (container: Container): void => {
      // @ts-expect-error Greeting is a string, not a Mailer
      container.class(Signup, [Greeting, Greeting]);
      // @ts-expect-error a key is missing
      container.class(Signup, [Mailer]);
      // @ts-expect-error Mailer's constructor takes an argument
      container.class(Mailer);
      // @ts-expect-error a string is not a key
      container.class(Signup, [Mailer, 'greeting']);
      expectTypeOf(container.class(Mailer, [Options])).toEqualTypeOf(container);
    };
    expectTypeOf(check).toBeFunction();
  });

  it('refuses keys that are not keys', () => {
    expect(() =>
      new Container().class(Mailer, [42] as unknown as [typeof Options]),
    ).toThrow(
      new RegistrationError(
        'The dependencies of Mailer must be an array of keys (classes or tokens).',
      ),
    );
  });

  it('takes a class whose constructor parameters are optional, with or without their keys', () => {
    class Clock {
      constructor(readonly zone?: string) {}
    }
    class Stamp {
      constructor(
        readonly clock: Clock,
        readonly label?: string,
      ) {}
    }
    const container = new Container()
      .value(Greeting, 'utc')
      .class(Clock)
      .class(Stamp, [Clock])
      .class(key('labelled'), Stamp, [Clock, Greeting]);
    expect(container.get(Clock).zone).toBeUndefined();
    expect(container.get(Stamp).label).toBeUndefined();
    expect(container.get<Stamp>(key('labelled')).label).toBe('utc');
  });

  it('reports a missing dependency when building, with the path', () => {
    const container = new Container().class(Mailer, [Options]);
    expect(() => container.get(Mailer)).toThrow(NotRegisteredError);
    expect(() => container.get(Mailer)).toThrow(
      'No service is registered for Token(MailerOptions) (while resolving Mailer).',
    );
  });

  it('lets build check the keys of services it does not build', async () => {
    const container = new Container()
      .class(Mailer, [Options], { lifetime: 'transient' })
      .class(Notifier, MailNotifier, [Mailer], { lifetime: 'scoped' })
      .class(Signup, [Mailer, Greeting], { lifetime: 'scoped' });
    const failures = await failuresOf(container);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toBeInstanceOf(NotRegisteredError);
    expect((failures[0] as Error).message).toMatch(
      /^No service is registered for Token\(MailerOptions\) \(while resolving Mailer\)\./,
    );
    expect((failures[1] as Error).message).toMatch(
      /^No service is registered for Token\(Greeting\) \(while resolving Signup\)\./,
    );
  });

  it('lets build report a multi key taken as one dependency', async () => {
    const container = new Container()
      .value(Options, { host: 'a' }, { multi: true })
      .class(Mailer, [Options], { lifetime: 'transient' });
    const failures = await failuresOf(container);
    expect(failures).toHaveLength(1);
    expect((failures[0] as Error).message).toMatch(
      /^Token\(MailerOptions\) has multi registrations, so Mailer can't take it as one dependency/,
    );
  });

  it('counts scope values and aliases as provided', async () => {
    const Aliased = key<MailerOptions>('options');
    const container = new Container()
      .alias(Aliased, Options)
      .class(Mailer, [Aliased], { lifetime: 'transient' });
    expect(await failuresOf(container, { scopeValues: [Options] })).toEqual([]);
    expect(
      await failuresOf(
        new Container().class(Mailer, [Aliased], {
          lifetime: 'transient',
        }),
        {
          scopeValues: [Aliased],
        },
      ),
    ).toEqual([]);
  });
});
