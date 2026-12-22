# Workflow

- Never push to `main`. Every change goes: branch -> pull request -> merge.
- Run `npm test` before opening a pull request. The test files can be run in parallel, one `node --test test/<file>` each.
- Claude calls use `claude-opus-5-5` through the official `@anthropic-ai/sdk`. Check the SDK's types before changing request fields.
- Replies in the widget are always shown as text, never HTML.
