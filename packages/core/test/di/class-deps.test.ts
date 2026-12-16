import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Container,
  NotRegisteredError,
  RegistrationError,
  Token,
  ValidationError,
} from '../../src/index.js';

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
  options?: Parameters<Container['validate']>[0],
): Promise<unknown[]> => {
  const error = await container.validate(options).then(
    () => undefined,
    (e: unknown) => e,
  );
  return error instanceof ValidationError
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
      // String and symbol keys fit any parameter.
      container.class(Signup, ['mailer', Symbol.for('greeting')]);
      expectTypeOf(container.class(Mailer, [Options])).toEqualTypeOf(container);
    };
    expectTypeOf(check).toBeFunction();
  });

  it('refuses keys that are not keys, too few keys, and a class that needs arguments without them', () => {
    const container = new Container();
    expect(() =>
      container.class(Mailer, [42] as unknown as [typeof Options]),
    ).toThrow(
      new RegistrationError(
        'The dependencies of Mailer must be an array of keys (classes, tokens, strings or symbols).',
      ),
    );
    expect(() =>
      container.class(Signup, [Mailer] as unknown as [
        typeof Mailer,
        typeof Greeting,
      ]),
    ).toThrow(
      'Signup takes 2 constructor arguments, but 1 key was given for Signup.',
    );
    expect(() =>
      container.class(Mailer as unknown as new () => Mailer),
    ).toThrow(
      'Mailer takes constructor arguments: name the services to pass, in order, such as class(Mailer, [Dependency]), or register it with factory.',
    );
  });

  it('reports a missing dependency when building, with the path', () => {
    const container = new Container().class(Mailer, [Options]);
    expect(() => container.get(Mailer)).toThrow(NotRegisteredError);
    expect(() => container.get(Mailer)).toThrow(
      'No service is registered for Token(MailerOptions) (while resolving Mailer).',
    );
  });

  it('lets validate check the keys of services it does not build', async () => {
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

  it('counts scope values and aliases as provided', async () => {
    const container = new Container()
      .alias('options', Options)
      .class(Mailer, ['options'], { lifetime: 'transient' });
    expect(await failuresOf(container, { scopeValues: [Options] })).toEqual([]);
    expect(
      await failuresOf(
        new Container().class(Mailer, ['options'], { lifetime: 'transient' }),
        {
          scopeValues: ['options'],
        },
      ),
    ).toEqual([]);
  });
});
