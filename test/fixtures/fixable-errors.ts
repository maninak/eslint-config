// Fixture: antfu errors whose rule has a fix, and one kept as an error
export function compare(a: number, b: string): boolean {
  if (1 === a) {
    return true
  }

  return a == Number(b)
}

export function makeList(): number[] {
  return new Array(0, 1)
}

export var legacy = 1
