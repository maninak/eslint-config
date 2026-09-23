// Fixture: type-aware behaviours. Loaded with options.typescript.tsconfigPath.

// ts/promise-function-async: a function that returns a Promise but is not async.
function notAsync(): Promise<number> {
  return Promise.resolve(1)
}
