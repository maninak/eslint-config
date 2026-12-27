export function forgetGone(ids: Set<string>, isGone: (id: string) => boolean): boolean {
  return [...ids].filter((id) => isGone(id) && ids.delete(id)).length > 0
}

export function hasNoZero(numbers: number[]): boolean {
  return !numbers.find((number) => number === 0)
}

export function reportLater(progress: { count: number }, report: (count: number) => void) {
  setTimeout(() => report(progress.count), 100)
}

const digits = /\d/g

export function describeDigits(text: string): string {
  if (text.match(digits)) {
    return 'has digits'
  }

  return 'no digits'
}

export function isSecure(links: Record<string, string>, id: string): boolean {
  return /^https:/.test(links[id] as string)
}
