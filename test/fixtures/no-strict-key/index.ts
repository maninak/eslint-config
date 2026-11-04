// Fixture for maninak/no-nullish-comparison under a tsconfig with no `strict` key.
declare const rec: { id: string } | undefined

// @case comparison-reported
export const _comparison = rec === undefined

// @case double-negation-still-runs
export const _bang = !!rec
