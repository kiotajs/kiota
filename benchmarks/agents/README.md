# Coding agents on kiota

Can a coding agent build a kiota application, and does the [guide for agents](../../docs/agents.md) help it? This folder
has the tasks and the tests that we measured it with, and what came out.

## Results

2026-12-27, kiota 0.15.0. Each agent got one task and an empty project with kiota installed. Half of them also had what
[Coding agents](../../docs/agents.md) sets up: the documentation, and the lines in `AGENTS.md`. Then tests the agent never
saw ran against its application.

|                                      | Without the guide | With the guide |
| ------------------------------------ | ----------------- | -------------- |
| Applications that passed every test  | 8 of 8            | 8 of 8         |
| Tokens, all runs together            | 911,000           | 907,000        |
| Features written as modules          | 0 of 8            | 8 of 8         |
| Services registered in the container | 3 of 8            | 8 of 8         |

- **Agents get kiota right without help.** Those without the guide worked from the types and sources in `node_modules`.
  The guide made no difference to whether the application worked, or to the tokens it took.
- **The guide changes how the code is laid out.** With it, every application was made of modules, with its services in the
  container, as these docs suggest. Without it, none used modules, and five kept their services out of it.

What this doesn't show:

- It is 16 runs: each of the four tasks once with Claude Sonnet 5.6 and once with Claude Haiku 5.5, on each side. No other
  company's model was tried.
- Every run passed, so the tasks are too easy to tell the two sides apart on correctness. Harder ones, or changes to a
  large application, may differ.
- The agents read the documentation from a folder in `node_modules`. The lines now lead to the website, which we haven't
  measured.
- We chose the last two rows after reading the code, not before.
- The agents were told to read `AGENTS.md`, since they didn't start in the project's folder, where a coding tool would
  load it by itself.
- For the Haiku runs we checked which files were read: the agents with the guide read it, and none read kiota's
  repository or these tests. We didn't check that for the Sonnet runs.

## Run it again

1. Make a project with the `package.json` and `tsconfig.json` of [Creating a project](../../docs/getting-started.md), and
   install `@kiotajs/core`, `@kiotajs/openapi`, `@kiotajs/testing`, `zod`, `vitest`, `typescript` and `@types/node`. Add
   the scripts `typecheck` (`tsc --noEmit`) and `test` (`vitest run`).
2. Write an `AGENTS.md` that says how to run both. For the side with the guide, add the lines from
   [Coding agents](../../docs/agents.md#set-up-a-project).
3. Give an agent [`tasks/common.md`](tasks/common.md) and one task. For the checkout, copy
   [`tasks/checkout-db.ts`](tasks/checkout-db.ts) to `src/db.ts` first.
4. When it is done, copy the task's file from `tests/` into the project's `test/`, and run it with Vitest.

| Task                          | Tests                                        | What it takes                                               |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------- |
| [Rooms](tasks/rooms.md)       | [`rooms.test.ts`](tests/rooms.test.ts)       | Checked input, lists in the query, conflicts, OpenAPI       |
| [Notes](tasks/notes.md)       | [`notes.test.ts`](tests/notes.test.ts)       | Settings, sign-in, a service for each request, an audit log |
| [Checkout](tasks/checkout.md) | [`checkout.test.ts`](tests/checkout.test.ts) | One transaction in three services, closing the database     |
| [Webhooks](tasks/webhooks.md) | [`webhooks.test.ts`](tests/webhooks.test.ts) | Signatures of raw bodies, server-sent events, stopping      |
