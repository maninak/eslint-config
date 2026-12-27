// Fixture for maninak/no-nullish-comparison. Do not auto-fix.
// Its autofixed form is no-nullish-comparison.fixed.ts, and both typecheck.
// Each case has a `// @case <name>` anchor used by tests to locate lines.

interface Rec {
  id: string
  activeAt: number
  label: string
  isNew: boolean
}
type Rid = string & { readonly __brand: 'rid' }
interface WorkRef {
  oid: string
}

declare const rec: Rec | undefined
declare const other: Rec | undefined
declare const maybeNull: Rec | null
declare const both: Rec | null | undefined
declare const name: string | undefined
declare const rid: Rid | undefined
declare const prefixed: `rad:${string}` | undefined
declare const edit: string | null | WorkRef
declare const count: number | undefined
declare const flag: boolean | undefined
declare const anything: any
declare const dictionary: Record<string, Rec> | undefined
declare const closedMapped: Readonly<Rec> | undefined
declare const level: 0 | 1 | undefined
declare const code: 1 | 2 | undefined
declare const blankable: '' | 'a' | undefined
declare const voidable: Rec | void
declare const unknownValue: unknown
declare const emptyType: {} | undefined
declare const iterable: Iterable<string> | undefined
declare const list: (Rec | undefined)[]
declare const handler: () => void
declare const isReady: boolean
declare const now: number
declare function getRec(): Rec | undefined
declare function getBoth(): Rec | null | undefined
declare function assertSet(value: unknown): asserts value
declare function useValue(value: unknown): void

// @case test-position
export function _inTests(): number {
  if (rec === undefined) {
    return 0
  }
  while (other !== undefined) {
    break
  }

  return undefined === maybeNull ? 1 : rec.activeAt
}

// @case yoda
export const _yoda = undefined === rec ? 0 : rec.activeAt

// @case both-values-pair
export const _pair1 = both === null || both === undefined ? 0 : both.activeAt
export const _pair2 = both !== null && both !== undefined && both.isNew
export const _loose = both == null ? 0 : both.activeAt
export const _looseSet = both != null

// @case both-values-pair-in-parens
export const _pairInParens = (both === null) || both === undefined

// @case ternary-flip
export const _flip = rec === undefined ? {} : { name: rec.id }
export const _flipMultiline =
  rec === undefined
    ? (useValue(now), 0)
    : rec.activeAt
// an arrow with a return type cannot move to the middle of a ternary
export const _noFlipArrow = rec === undefined ? 0 : (): number => 1
// the comment keeps the branches in place
export const _noFlip = rec === undefined ? /* none */ 0 : rec.activeAt

// @case value-single
export const _value = rec !== undefined
export const _valueMissing = rec === undefined

// @case value-chain-rest-silent-on-operand
export const _chainUnread = rec !== undefined && !isReady

// @case value-chain-rest-reads-boolean
export const _chainRead = rec !== undefined && now - rec.activeAt > 5
export const _chainTwo = rec !== undefined && other !== undefined && rec.id === other.id

// @case value-chain-rest-reads-not-boolean
export const _chainLabel = { label: rec !== undefined && rec.label }

// @case value-chain-missing
export const _chainMissing = rec === undefined || now - rec.activeAt > 5

// @case spread
export const _spread = { ...(rec !== undefined && { name: rec.id }) }
export const _spreadChain = { ...(rec !== undefined && isReady && { name: rec.id }) }

// @case statement-chain
rec !== undefined && useValue(rec.id)

// @case saved-chain-conditions
const isNewVisit = rec !== undefined && now - rec.activeAt > 5
export const _savedNarrow = isNewVisit ? rec.activeAt : 0
const isChained = rec !== undefined && isReady
export function _savedInChain(): number {
  return !isChained || !isReady ? 0 : rec.activeAt
}

// @case saved-chain-spread
const isLeftOut = rec !== undefined && rec.id !== 'x'
export const _savedSpread = { ...(isLeftOut && { name: rec.id }) }

// @case saved-chain-narrows-into-a-value
const isLatest = rec !== undefined && isReady
export const _savedNarrowsValue = { ...(isLatest && { name: rec.id }), isLatest }

// @case saved-chain-used-as-value
const isValueUse = rec !== undefined && now - rec.activeAt > 5
export const _savedValue = isValueUse === false

// @case saved-chain-read-as-value
const isVisible = rec !== undefined && isReady
export const _optionalField: { n?: number | boolean } = { n: isVisible && now }

// @case saved-chain-exported
export const _savedExported = rec !== undefined && now - rec.activeAt > 5
export const _usesExported = _savedExported ? 1 : 0

// @case saved-chain-annotated
const isAnnotated: boolean = rec !== undefined && now - rec.activeAt > 5
export const _usesAnnotated = isAnnotated ? 1 : 0

// @case saved-chain-no-condition-use
const isNeverTested = rec !== undefined && now - rec.activeAt > 5
export const _neverTested = { isNeverTested }

// @case saved-single-condition
const hasRec = rec !== undefined
export const _savedSingle = hasRec ? rec.activeAt : 0

// @case saved-single-value
const hasOther = other !== undefined
export const _savedSingleValue = { hasOther }

// @case saved-let
let isReassignable = rec !== undefined
export const _usesLet = isReassignable ? 1 : 0

// @case saved-missing
const isMissing = rec === undefined
export const _savedMissing = isMissing ? 0 : rec.activeAt

// @case narrowing-positions
export function _assertNarrows(): string {
  assertSet(rec !== undefined)

  return rec.id
}
const isAliased = other !== undefined
const isAliasOfAlias = isAliased
export const _throughAlias = isAliasOfAlias ? other.id : ''
const isOnTheRight = other !== undefined
const isRightChain = isReady && isOnTheRight
export const _throughRightSide = isRightChain ? other.id : ''
export function _switchTrue(): string {
  switch (true) {
    case rec !== undefined:
      return rec.id
    default:
      return ''
  }
}
export function _comparedToTrue(): string {
  if ((rec !== undefined) === true) {
    return rec.id
  }

  return ''
}
export function _lastInSequence(): string {
  if ((useValue(now), rec !== undefined)) {
    return rec.id
  }

  return ''
}

// @case inferred-predicate
export const _filtered: Rec[] = list.filter((item) => item !== undefined)
function isDefined(item: Rec | undefined) {
  return item !== undefined
}
export const _everyDefined = list.every(isDefined)
export const _filteredBang: Rec[] = list.filter((item) => !!item)

// @case explicit-predicate
export const _explicit = list.filter((item): item is Rec => item !== undefined)

// @case string-mixed-with-object
export const _editKind = edit === null ? 'deleted' : 'modified'

// @case holds-both-checks-one
export function _lookup(): number {
  if (both === null) {
    return 1
  }

  return 2
}
export const _bothUndefined = both === undefined ? 1 : 2
export const _twoCalls = getBoth() === null || getBoth() === undefined

// @case holds-other-nullish-value
export const _wrongNull = rec === null ? 1 : 2
export const _wrongUndefined = maybeNull === undefined ? 1 : 2

// @case holds-neither-value
export function _holdsNeither(): number {
  if (handler !== undefined) {
    return 1
  }

  return handler === null ? 2 : 3
}

// @case narrowed-to-one-value
export function _narrowed(): number {
  if (both === null) {
    return 1
  }

  return both === undefined ? 2 : both.activeAt
}

// @case falsy-values-are-real
export const _silent = [
  count === undefined,
  flag === undefined,
  anything === undefined,
  unknownValue === undefined,
  emptyType === undefined,
  iterable === undefined,
  level === undefined,
  blankable === undefined,
  voidable === undefined,
]

// @case generics
export function _generic<T>(
  value: T | undefined,
  record?: Rec & T,
  mapped?: Readonly<T>,
  ownMapped?: { [K in keyof T]: T[K] },
): boolean[] {
  return [value === undefined, record === undefined, mapped === undefined, ownMapped === undefined]
}
export function _constrained<T extends Rec>(value: T | undefined): boolean {
  return value === undefined
}
export function _constrainedMapped<L extends { length: number }, S extends Rec | string>(
  lengthy?: Readonly<L>,
  union?: Partial<S>,
  ownLengthy?: { [K in keyof L]: L[K] },
  nested?: Readonly<Readonly<L>>,
): boolean[] {
  return [
    lengthy === undefined,
    union === undefined,
    ownLengthy === undefined,
    nested === undefined,
  ]
}

// @case non-empty-literals
export const _prefixed = prefixed === undefined
export const _code = code === undefined
export const _dictionary = dictionary === undefined
export const _closedMapped = closedMapped === undefined

// @case strings
export const _stringTest = name === undefined ? 0 : name.length
export const _brandTest = rid !== undefined ? rid.length : 0
export const _stringSaved = name !== undefined
export const _stringUseSaved = _stringSaved ? 1 : 0
export const _stringReads = { kept: name !== undefined && name.length }

// @case string-loose-empty
export const _looseEmpty = name === undefined || name == ''

// @case string-open-template
export function _openTemplate<T extends string>(value: `${T}` | undefined): boolean {
  return value === undefined
}

// @case string-or-empty
export const _empty = name === undefined || name === '' ? 0 : name.length
export const _emptyFlipped = name !== '' && name !== undefined

// @case double-negation
export const _bang = !!rec
export const _bangString = !!name && isReady
export const _bangReads = !!count && count > 1
export const _bangReadsValue = { kept: !!count && count }
export function _bangInChain(): number {
  return !!rec && isReady ? 1 : 0
}
const bangSaved = !!rec
export const _bangNarrow = bangSaved ? rec.activeAt : 0
const bangUnused = !!name
export const _bangValue = { bangUnused }

// @case double-negation-owned-by-another-rule
export const _bangTest = !!rec ? 1 : 0

// @case operand-forms
export const _call = getRec() === undefined
export const _coalesce = (rec ?? other) === undefined
export const _coalesceChain = (rec ?? other) !== undefined && isReady
export function _assigned(): void {
  let found: Rec | undefined
  while ((found = getRec()) !== undefined) {
    useValue(found)
  }
}
export const _casted = (anything as Rec | undefined) === undefined
export const _sequence = (useValue(now), rec) !== undefined
export const _chainOptional = rec?.label === undefined ? 0 : 1

// @case boolean-shadowed
export function _shadowedBoolean(Boolean: unknown): boolean {
  useValue(Boolean)

  return rec !== undefined
}

// @case statement-would-join-the-line-above
useValue(now)
undefined !== (rec ?? other) ? useValue(now) : useValue(isReady)

// @case glued-tokens
export function _glued(): boolean {
  return!!rec
}

// @case not-a-comparison-we-own
export const _literal = rec === (undefined as unknown)
export function _shadowedUndefined(undefined: Rec): boolean {
  return rec === undefined
}
export const _other = now === 5
export const _looseEmptyAlone = name == ''

// @case comment-inside
export const _commented = rec /* why */ === undefined

// @case always-defined-function
declare const api: { run: () => boolean }
const _fnSaved = !!api.run && now === 5
export const _fnRead = _fnSaved ? 1 : 0
declare const eitherFn: (() => void) | ((a: number) => void)
export const _fnUnion = !!eitherFn && now === 5 ? 1 : 0
declare const job: Promise<number>
export const _promiseChain = !!job && now === 5 ? 1 : 0
declare const maybeJob: Promise<number> | undefined
export const _maybePromiseChain = !!maybeJob && now === 5 ? 1 : 0
export const _fnLone = !!api.run

// @case function-inside-an-operand
declare const isOn: boolean
export const _fnNested = !!(isOn && api.run) && now === 5 ? 1 : 0
declare const holder: { run: () => boolean } | undefined
export const _fnCompared = (holder && holder.run) != null && now === 5 ? 1 : 0
export const _fnFlipped = (holder && holder.run) === undefined ? 1 : 0

// @case promise-inside-an-operand
declare const jobHolder: { job: Promise<number> } | null
export const _promiseFlipped = (jobHolder && jobHolder.job) == null ? 1 : 0
export function _promiseNegated(): number {
  if ((jobHolder && jobHolder.job) == null) {
    return 1
  }

  return 0
}

// @case enum-member
enum Mode {
  Off,
  On,
}
export const _enumChain = !!Mode.On && now === 5 ? 1 : 0

// @case whole-test-function
export function _fnTest(): number {
  if (!!api.run) {
    return 1
  }

  return Boolean(job) ? 2 : 0
}

// @case validated-by-type
interface StoredGap {
  refused?: string[]
  seed?: { rid: string }
  place?: { id: number }
  isSaid?: true
  counts?: { list: string[] }
  at?: Date
  kind?: 'full' | 'half'
}
declare function isPlace(value: unknown): value is { id: number }
export function _isStoredGap(value: unknown): boolean {
  const gap = value as StoredGap
  if (gap.place !== undefined && !isPlace(gap.place)) {
    return false
  }
  if (gap.at === undefined) {
    return true
  }

  return (
    (gap.refused === undefined || Array.isArray(gap.refused)) &&
    (gap.isSaid === undefined || gap.isSaid === true) &&
    (gap.counts === undefined || Array.isArray(gap.counts.list)) &&
    (gap.seed === undefined || (typeof gap.seed === 'object' && gap.seed !== null))
  )
}
export function _isTrustedGap(gap: StoredGap): boolean {
  return (
    (gap.at === undefined || gap.at instanceof Date) &&
    (gap.refused === undefined || Array.isArray(gap.refused)) &&
    (gap.isSaid === undefined || gap.isSaid === true) &&
    (gap.counts === undefined || Array.isArray(gap.counts.list))
  )
}
export function _readGap(text: string): 'full' | 'half' | undefined {
  const gap = JSON.parse(text) as StoredGap | null
  const isKnown = gap?.kind === undefined || gap.kind === 'full' || gap.kind === 'half'

  return isKnown ? gap?.kind : undefined
}
export function _describeMark(value: unknown): string {
  const mark = value as { at?: string } | undefined
  if (mark !== undefined && typeof mark.at !== 'string') {
    return 'damaged'
  }

  return mark === undefined ? 'missing' : 'ok'
}

// @case cast-from-a-known-type
declare const base: object
const narrowed = base as { tags?: string[] }
export const _narrowedTags = narrowed.tags === undefined ? 1 : 0
