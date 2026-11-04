// Fixture for maninak/no-nullish-comparison under `strictNullChecks: false`.
declare const rec: { id: string } | undefined

// @case comparison-skipped
export const _comparison = rec === undefined

// @case double-negation-still-runs
export const _bang = !!rec
