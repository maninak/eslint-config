// @ts-nocheck
// @ts-nocheck a tool we do not control writes this

// @case ignore-without-reason
// @ts-ignore
export const c1: number = 'a'

// @case ignore-with-reason
// @ts-ignore the library types this wrong
export const c2: number = 'a'

// @case expect-error-with-short-reason
// @ts-expect-error wrong
export const c3: number = 'a'

// @case expect-error-with-reason
// @ts-expect-error the library types this wrong
export const c4: number = 'a'
