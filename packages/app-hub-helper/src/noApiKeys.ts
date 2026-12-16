// Stands in for @anthropic-ai/sdk in the bundle. The helper never talks to an AI with an API key, so that code is
// left out: a smaller file, and nothing to misuse if a check were ever missed.
export default class NoApiKeys {
  constructor() { throw new Error('App Hub Helper does not use API keys.') }
}
