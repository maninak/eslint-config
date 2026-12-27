interface SeedRow {
  isFound: boolean
  isBlocked: boolean
  status: string
  failure?: { reason: string }
  park?: { reason: string }
}
declare function save(isDown: boolean): void
export function _isDown(row: SeedRow, isSearching: boolean): boolean {
  return (
    !row.isFound &&
    !row.isBlocked &&
    !isSearching &&
    row.status !== 'connected' &&
    row.failure !== undefined &&
    row.park === undefined
  )
}
export function _saveIsDown(row: SeedRow): void {
  save(row.failure !== undefined && row.park === undefined)
}
export const _isUpAndFound = (row: SeedRow): boolean => (
  row.isFound && !row.isBlocked && row.status !== 'connected' && row.failure !== undefined && row.park === undefined
)
export function _isHeld(row: SeedRow): boolean {
  const isHeld = (row.isFound && row.failure !== undefined && row.park === undefined)

  return isHeld
}
