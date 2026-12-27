interface SeedRow {
  isFound: boolean
  isBlocked: boolean
  status: string
  failure?: { reason: string }
  park?: { reason: string }
}

declare function save(isDown: boolean): void
export function _isDown(row: SeedRow, isSearching: boolean): boolean {
  return Boolean(
    !row.isFound &&
    !row.isBlocked &&
    !isSearching &&
    row.status !== 'connected' &&
    row.failure &&
    !row.park,
  )
}

export function _saveIsDown(row: SeedRow): void {
  save(Boolean(row.failure && !row.park))
}

export function _isUpAndFound(row: SeedRow): boolean {
  return Boolean(
    row.isFound && !row.isBlocked && row.status !== 'connected' && row.failure && !row.park,
  )
}

export function _isHeld(row: SeedRow): boolean {
  const isHeld = Boolean(row.isFound && row.failure && !row.park)
  return isHeld
}
