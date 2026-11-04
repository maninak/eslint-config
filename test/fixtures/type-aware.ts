// Fixture: type-aware behaviours. Loaded with options.typescript.tsconfigPath.

// ts/promise-function-async: a function that returns a Promise but is not async.
function notAsync(): Promise<number> {
  return Promise.resolve(1)
}

// ts/no-unsafe-enum-assignment: a number assigned to a numeric enum.
enum Direction {
  Up,
}
const direction: Direction = 7 as number
export { direction, Direction }
