// Fixture for maninak/no-nullish-comparison with no tsconfig at the lint root.
declare const rec: { id: string } | undefined
declare const list: (string | undefined)[]

// @case comparison-skipped
export const _comparison = rec === undefined

// @case double-negation-still-runs
export const _bang = !!rec

// @case parameter-may-be-an-inferred-predicate
export const _filtered = list.filter((item) => !!item)
