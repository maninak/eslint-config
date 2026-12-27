import type { Rule, Scope } from 'eslint'
import type { BinaryExpression, ConditionalExpression, Node, UnaryExpression } from 'estree'
import type tsModule from 'typescript'
import type { TypedEnv } from './bare-test.js'
import { createTestJudge, isStrictNullChecksOn, loadTypescript } from './bare-test.js'

/** Any node but `Program`, so `parent` is never `null`. */
type AstNode = Exclude<Rule.Node, { parent: null }>
type Range = [number, number]

/** What a site's type can hold once `null` and `undefined` are set aside. */
interface TypeShape {
  holdsUndefined: boolean
  holdsNull: boolean
  holdsString: boolean
  /** Objects, symbols and non-empty literals, which are never falsy. */
  holdsTruthy: boolean
  /**
   * Numbers, booleans, bigints and anything unresolvable, where falsy is often a real value.
   */
  holdsOther: boolean
}

/** One operand tested for being set or missing, by comparisons or by `!!`. */
interface Check {
  first: AstNode
  last: AstNode
  operand: AstNode
  /** Whether the check is true when the value is missing, as `x === undefined` is. */
  isMissingCheck: boolean
  coversUndefined: boolean
  coversNull: boolean
  coversEmptyString: boolean
}

interface Leaf {
  node: AstNode
  operand: AstNode
  isMissingCheck: boolean
  literal: 'undefined' | 'null' | 'both' | 'empty'
}

interface Edit {
  range: Range
  text: string
}

interface Plan {
  /** The replacement, absent where only a person can pick the right form. */
  edit?: Edit
  /** The short form a message can quote, such as `!x`. */
  form: string
  blockedBy?: 'savedCheck' | 'valueCheck' | 'narrowCheck'
  /** Whether the edit wraps the operand in `Boolean(...)`, where TypeScript checks no test. */
  isBooleanWrapped?: boolean
}

const warnedTsconfigs = new Set<string>()

/**
 * Says once per tsconfig that its files skip comparisons, since nothing else would show it.
 */
function warnStrictNullChecksOff(options: tsModule.CompilerOptions): void {
  const tsconfig = String(options['configFilePath'] ?? 'the tsconfig in use')
  if (warnedTsconfigs.has(tsconfig)) {
    return
  }
  warnedTsconfigs.add(tsconfig)
  console.warn(
    `[@maninak/eslint-config] maninak/no-nullish-comparison skips null and undefined ` +
      `comparisons in the files of "${tsconfig}", because "strictNullChecks" is off there. It ` +
      `still checks \`!!x\`. Set the rule to "off" to silence this.`,
  )
}

/**
 * Reads the type info a file was parsed with, or `undefined` when comparisons cannot be
 * judged, which happens with no program or with `strictNullChecks` off, where `null` and
 * `undefined` vanish from every type.
 */
function resolveTypedEnv(services: unknown): TypedEnv | undefined {
  const { program, esTreeNodeToTSNodeMap: nodeMap } = (services ?? {}) as {
    program?: tsModule.Program | null
    esTreeNodeToTSNodeMap?: TypedEnv['nodeMap']
  }
  if (!program || !nodeMap) {
    return undefined
  }
  const ts = loadTypescript()
  if (!ts) {
    return undefined
  }
  const options = program.getCompilerOptions()
  if (!isStrictNullChecksOn(ts, options)) {
    warnStrictNullChecksOff(options)
    return undefined
  }

  return { ts, checker: program.getTypeChecker(), nodeMap }
}

/**
 * Whether the type maps over a type parameter, because `Readonly<T>` is `T` itself for a
 * primitive `T` and shows `T`'s constraint as its properties until then. The checker prints
 * only such a type as a mapped type, and spells out the members of any other.
 */
function isOpenMappedType(type: tsModule.Type, env: TypedEnv): boolean {
  if (!((type as tsModule.ObjectType).objectFlags & env.ts.ObjectFlags.Mapped)) {
    return false
  }
  const printed = env.checker.typeToTypeNode(
    type,
    undefined,
    env.ts.NodeBuilderFlags.InTypeAlias,
  )

  return !printed || env.ts.isMappedTypeNode(printed)
}

/**
 * Whether a falsy primitive fits the object type, as `''` fits `{}`, `String` or
 * `Iterable<string>`.
 */
function canObjectHoldFalsyPrimitive(type: tsModule.Type, env: TypedEnv): boolean {
  const { checker } = env

  return (
    isOpenMappedType(type, env) ||
    [
      checker.getStringType(),
      checker.getNumberType(),
      checker.getBooleanType(),
      checker.getBigIntType(),
    ].some((primitive) => checker.isTypeAssignableTo(primitive, type))
  )
}

function addIntersectionToShape(
  type: tsModule.IntersectionType,
  env: TypedEnv,
  shape: TypeShape,
): void {
  const parts = createEmptyShape()
  for (const part of type.types) {
    addTypeToShape(part, env, parts)
  }
  // A primitive in an intersection is the value and the rest is a brand, so it decides first
  if (parts.holdsString) {
    shape.holdsString = true
  } else if (parts.holdsOther) {
    shape.holdsOther = true
  } else {
    shape.holdsTruthy = true
  }
}

function addLiteralToShape(type: tsModule.Type, env: TypedEnv, shape: TypeShape): boolean {
  const typeFlags = env.ts.TypeFlags
  if (type.flags & typeFlags.StringLiteral) {
    if ((type as tsModule.StringLiteralType).value === '') {
      shape.holdsString = true
    } else {
      shape.holdsTruthy = true
    }
  } else if (type.flags & typeFlags.TemplateLiteral) {
    // `rad:${string}` cannot be empty, while `${string}` can
    if ((type as tsModule.TemplateLiteralType).texts.some((text) => text !== '')) {
      shape.holdsTruthy = true
    } else {
      shape.holdsString = true
    }
  } else if (type.flags & typeFlags.NumberLiteral) {
    if ((type as tsModule.NumberLiteralType).value === 0) {
      shape.holdsOther = true
    } else {
      shape.holdsTruthy = true
    }
  } else if (type.flags & typeFlags.BooleanLiteral) {
    if (env.checker.typeToString(type) === 'true') {
      shape.holdsTruthy = true
    } else {
      shape.holdsOther = true
    }
  } else {
    return false
  }

  return true
}

function addTypeToShape(type: tsModule.Type, env: TypedEnv, shape: TypeShape): void {
  const typeFlags = env.ts.TypeFlags
  if (type.flags & typeFlags.Undefined) {
    shape.holdsUndefined = true
  } else if (type.flags & typeFlags.Null) {
    shape.holdsNull = true
  } else if (type.flags & typeFlags.Never) {
    // An empty union member adds nothing
  } else if (type.isUnion()) {
    for (const member of type.types) {
      addTypeToShape(member, env, shape)
    }
  } else if (type.isIntersection()) {
    addIntersectionToShape(type, env, shape)
  } else if (
    type.flags &
    (typeFlags.TypeParameter |
      typeFlags.IndexedAccess |
      typeFlags.Conditional |
      typeFlags.Substitution)
  ) {
    const constraint = env.checker.getBaseConstraintOfType(type)
    if (constraint && constraint !== type && !(constraint.flags & typeFlags.Unknown)) {
      addTypeToShape(constraint, env, shape)
    } else {
      shape.holdsOther = true
    }
  } else if (addLiteralToShape(type, env, shape)) {
    // Recorded by the call
  } else if (type.flags & (typeFlags.String | typeFlags.StringMapping)) {
    shape.holdsString = true
  } else if (
    type.flags &
    (typeFlags.ESSymbol | typeFlags.UniqueESSymbol | typeFlags.NonPrimitive)
  ) {
    shape.holdsTruthy = true
  } else if (type.flags & typeFlags.Object && !canObjectHoldFalsyPrimitive(type, env)) {
    shape.holdsTruthy = true
  } else {
    shape.holdsOther = true
  }
}

function createEmptyShape(): TypeShape {
  return {
    holdsUndefined: false,
    holdsNull: false,
    holdsString: false,
    holdsTruthy: false,
    holdsOther: false,
  }
}

function needsParensUnderUnary(node: Node): boolean {
  return ![
    'ArrayExpression',
    'AwaitExpression',
    'CallExpression',
    'ChainExpression',
    'Identifier',
    'Literal',
    'MemberExpression',
    'NewExpression',
    'ObjectExpression',
    'TemplateLiteral',
    'ThisExpression',
    'TSNonNullExpression',
    'UnaryExpression',
  ].includes(node.type)
}

function isLogical(node: Rule.Node): node is AstNode & { type: 'LogicalExpression' } {
  return node.type === 'LogicalExpression' && node.operator !== '??'
}

function isDoubleNegationInner(node: Node): node is UnaryExpression {
  return node.type === 'UnaryExpression' && node.operator === '!'
}

/** Whether reading `node` twice is safe and the two reads see one value. */
function isPureReference(node: Node): boolean {
  if (node.type === 'Identifier' || node.type === 'ThisExpression') {
    return true
  }
  if (node.type === 'MemberExpression') {
    return (
      isPureReference(node.object) &&
      (!node.computed || node.property.type === 'Literal' || isPureReference(node.property))
    )
  }
  const inner = (node as { expression?: Node }).expression
  const isWrapper = ['ChainExpression', 'TSNonNullExpression'].includes(node.type)

  return isWrapper && Boolean(inner) && isPureReference(inner!)
}

/**
 * Reports `=== undefined`, `!== undefined`, `=== null`, `!== null`, `== null`, `!= null` and
 * `!!x`, and rewrites them to truthiness where the type proves that keeps the behaviour.
 *
 * A comparison's outcome depends on the type left after setting `null` and `undefined` aside:
 * - can't be falsy: autofixed, by a form that keeps the value and TypeScript's narrowing
 * - string: reported with suggestions, because `''` may be a real value
 * - string mixed with an object or symbol, number, boolean, generic, `any`, `unknown`, `{}`:
 *   unreported, because no truthiness form keeps the behaviour
 * - holds a nullish value the check does not cover, or neither value: unreported, because
 *   truthiness would match more than the check does
 *
 * `!!x` needs no types. A fix that leaves a value bare where TypeScript rejects it, as an
 * always-defined function, is dropped with the report, and with no types in a TypeScript file
 * only the fix is. A function whose type predicate is inferred keeps its checks, because the
 * predicate exists only through them. The `strings` option set to `'off'` stops the string
 * reports, for a repo with a backlog.
 */
const noNullishComparison: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    fixable: 'code',
    hasSuggestions: true,
    schema: [
      {
        type: 'object',
        properties: { strings: { enum: ['suggest', 'off'] } },
        additionalProperties: false,
      },
    ],
    messages: {
      truthy: '`{{operand}}` is never falsy when set, so check it by truthiness: `{{form}}`.',
      emptyCheck:
        "This check already counts `''` as missing, so check by truthiness: `{{form}}`.",
      doubleNegation: 'Drop the `!!`: `{{form}}`.',
      doubleNegationUntyped:
        'Drop the `!!`: `{{form}}`, unless `{{operand}}` is always a function, a promise or an ' +
        'enum member. No autofix without type information.',
      savedCheck:
        'Check `{{operand}}` by truthiness. A saved condition has no autofix here: write ' +
        '`Boolean({{operand}})` if no later line narrows on it, otherwise move the check into ' +
        'its test.',
      valueCheck:
        'Check `{{operand}}` by truthiness. This spot has no autofix, because no rewrite keeps ' +
        'the value as it is: write a ternary on `{{operand}}`.',
      narrowCheck:
        'Check `{{operand}}` by truthiness. TypeScript narrows through this spot, so it has no ' +
        'autofix: write the check as a plain test, or pass `{{operand}}` to an assertion that ' +
        'takes any value.',
      string:
        "`''` behaves differently here. Use `{{missingForm}}` if empty means missing, `typeof` " +
        'if empty is a value. In doubt, `typeof`.',
      suggestTruthy: "Use `{{form}}`, where `''` counts as missing.",
      suggestTypeof: "Use `{{form}}`, where `''` stays a value and behaviour is unchanged.",
    },
  },

  create(context) {
    const src = context.sourceCode
    const text = src.getText()
    const options = context.options[0] as { strings?: 'suggest' | 'off' } | undefined
    const shouldReportStrings = options?.strings !== 'off'
    const env = resolveTypedEnv(src.parserServices)
    const judgeTest = createTestJudge(context)
    const consumedLeaves = new WeakSet<object>()
    const predicateByFunction = new Map<Node, boolean>()

    function isGlobalName(node: Node, name: string): boolean {
      let scope: Scope.Scope | null = src.getScope(node)
      while (scope) {
        if ((scope.set.get(name)?.defs.length ?? 0) > 0) {
          return false
        }
        scope = scope.upper
      }

      return true
    }

    function isBooleanCallArgument(node: AstNode): boolean {
      const { parent } = node

      return (
        parent.type === 'CallExpression' &&
        parent.callee.type === 'Identifier' &&
        parent.callee.name === 'Boolean' &&
        parent.arguments[0] === node &&
        isGlobalName(parent, 'Boolean')
      )
    }

    function readLiteral(side: Node): Leaf['literal'] | undefined {
      if (
        side.type === 'Identifier' &&
        side.name === 'undefined' &&
        isGlobalName(side, side.name)
      ) {
        return 'undefined'
      }
      if (side.type === 'Literal' && side.value === null && side.raw === 'null') {
        return 'null'
      }

      return side.type === 'Literal' && side.value === '' ? 'empty' : undefined
    }

    function readLeaf(node: BinaryExpression & AstNode): Leaf | undefined {
      if (!['===', '!==', '==', '!='].includes(node.operator)) {
        return undefined
      }
      const rightLiteral = readLiteral(node.right)
      const leftLiteral = readLiteral(node.left)
      const literal = rightLiteral ?? leftLiteral
      if (!literal) {
        return undefined
      }
      const isLoose = node.operator.length === 2
      if (isLoose && literal === 'empty') {
        return undefined // `x == ''` also matches 0 and [], so it is no emptiness check
      }

      return {
        node,
        operand: (rightLiteral ? node.left : node.right) as AstNode,
        isMissingCheck: node.operator.startsWith('='),
        literal: isLoose ? 'both' : literal,
      }
    }

    /** The left-nested leaves of the `&&` or `||` run `node` sits in. */
    function listRunLeaves(node: AstNode): AstNode[] {
      const { parent } = node
      if (!isLogical(parent)) {
        return [node]
      }
      let top = parent
      while (
        isLogical(top.parent) &&
        top.parent.operator === parent.operator &&
        top.parent.left === top
      ) {
        top = top.parent
      }
      const leaves: AstNode[] = []
      let current: AstNode = top
      while (isLogical(current) && current.operator === parent.operator) {
        leaves.unshift(current.right as AstNode)
        current = current.left as AstNode
      }
      leaves.unshift(current)

      return leaves
    }

    /** Whether only the joining operator of a pair stands between `left` and `right`. */
    function isJoinedByOperator(left: Node, right: Node, operator: string): boolean {
      const between = src.getTokensBetween(left, right)
      return between.length === 1 && between[0]?.value === operator
    }

    /**
     * Gathers the check starting at `leaf`: alone, or with the leaves right after it that test
     * the same reference, since `x === null || x === undefined` is one check on both values.
     */
    function buildCheck(leaf: Leaf): Check {
      const check: Check = {
        first: leaf.node,
        last: leaf.node,
        operand: leaf.operand,
        isMissingCheck: leaf.isMissingCheck,
        coversUndefined: leaf.literal === 'undefined' || leaf.literal === 'both',
        coversNull: leaf.literal === 'null' || leaf.literal === 'both',
        coversEmptyString: leaf.literal === 'empty',
      }
      const joiner = leaf.isMissingCheck ? '||' : '&&'
      const { parent } = leaf.node
      if (!isLogical(parent) || parent.operator !== joiner || !isPureReference(leaf.operand)) {
        return check
      }
      const leaves = listRunLeaves(leaf.node)
      const operandText = src.getText(leaf.operand)
      for (let i = leaves.indexOf(leaf.node) + 1; i < leaves.length; i++) {
        const nextNode = leaves[i]!
        const next = nextNode.type === 'BinaryExpression' ? readLeaf(nextNode) : undefined
        if (
          !next ||
          next.isMissingCheck !== leaf.isMissingCheck ||
          src.getText(next.operand) !== operandText ||
          !isJoinedByOperator(check.last, nextNode, joiner)
        ) {
          break
        }
        consumedLeaves.add(nextNode)
        check.last = nextNode
        check.coversUndefined ||= next.literal === 'undefined' || next.literal === 'both'
        check.coversNull ||= next.literal === 'null' || next.literal === 'both'
        check.coversEmptyString ||= next.literal === 'empty'
      }

      return check
    }

    /**
     * Which row of the rule's table a checked comparison falls in, or `undefined` for silent.
     */
    function classifyCheck(check: Check, typed: TypedEnv): 'truthy' | 'string' | undefined {
      const shape = createEmptyShape()
      const type = typed.checker.getTypeAtLocation(typed.nodeMap.get(check.operand))
      addTypeToShape(type, typed, shape)
      const isCoverageExact =
        (shape.holdsUndefined || shape.holdsNull) &&
        (!shape.holdsUndefined || check.coversUndefined) &&
        (!shape.holdsNull || check.coversNull)
      if (!isCoverageExact || shape.holdsOther) {
        return undefined
      }
      if (shape.holdsString) {
        if (check.coversEmptyString) {
          return 'truthy'
        }

        return shape.holdsTruthy ? undefined : 'string'
      }

      return shape.holdsTruthy ? 'truthy' : undefined
    }

    /**
     * Whether `node` tests the type of the operand or of a property of it: `typeof x`, a type
     * guard like `Array.isArray(x.list)`, or `x === true`, which plain `x` would say if its
     * type were certain.
     */
    function isTypeTestOf(node: Node, operandText: string, typed: TypedEnv): boolean {
      function isOperandOrProperty(candidate: Node): boolean {
        const candidateText = src.getText(candidate)

        return (
          candidateText.startsWith(operandText) &&
          /^(?:$|[.?[])/.test(candidateText.slice(operandText.length))
        )
      }

      if (node.type === 'UnaryExpression') {
        return node.operator === 'typeof'
          ? isOperandOrProperty(node.argument)
          : isTypeTestOf(node.argument, operandText, typed)
      }
      if (node.type === 'LogicalExpression' || node.type === 'BinaryExpression') {
        const isComparedToTrue =
          node.type === 'BinaryExpression' &&
          /^[!=]==$/.test(node.operator) &&
          src.getText(node.left) === operandText &&
          src.getText(node.right) === 'true'
        const isInstanceTest =
          node.operator === 'instanceof' && src.getText(node.left) === operandText

        return (
          isComparedToTrue ||
          isInstanceTest ||
          [node.left, node.right].some((side) => isTypeTestOf(side, operandText, typed))
        )
      }
      if (node.type !== 'CallExpression' || !node.arguments.some(isOperandOrProperty)) {
        return false
      }
      const signature = typed.checker.getResolvedSignature(
        typed.nodeMap.get(node) as tsModule.CallExpression,
      )

      return Boolean(signature && typed.checker.getTypePredicateOfSignature(signature))
    }

    /**
     * Whether `operand` is a variable cast from `any` or `unknown`, or a property of one, as
     * in `const row = JSON.parse(text) as Row`.
     */
    function isFromUncheckedCast(operand: Node, typed: TypedEnv): boolean {
      let root: Node = operand
      while (root.type === 'MemberExpression' || root.type === 'ChainExpression') {
        root = root.type === 'MemberExpression' ? root.object : root.expression
      }
      if (root.type !== 'Identifier') {
        return false
      }
      const { name } = root
      let scope: Scope.Scope | null = src.getScope(root)
      while (scope && !scope.set.has(name)) {
        scope = scope.upper
      }
      const definition = scope?.set.get(name)?.defs[0]
      const init = (definition?.type === 'Variable' ? definition.node.init : undefined) as
        { type: string; expression: Node } | null | undefined
      if (init?.type !== 'TSAsExpression') {
        return false
      }
      const { flags } = typed.checker.getTypeAtLocation(typed.nodeMap.get(init.expression))

      return Boolean(flags & (typed.ts.TypeFlags.Any | typed.ts.TypeFlags.Unknown))
    }

    /**
     * Whether the code around `check` is checking data it does not trust, because the operand
     * comes from an unchecked cast or the same condition also tests its type, as in
     * `x === undefined || typeof x === 'string'`. The declared type proves nothing there, and
     * `!x` would let `null`, `0`, `''` and `false` through.
     */
    function isValidation(check: Check, typed: TypedEnv): boolean {
      return (
        isFromUncheckedCast(check.operand, typed) ||
        isTypeTestOf(findChainRoot(check.first), src.getText(check.operand), typed)
      )
    }

    function isInInferredPredicate(node: AstNode): boolean {
      let current: Rule.Node | null = node.parent
      while (
        current &&
        !['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(
          current.type,
        )
      ) {
        current = current.parent
      }
      if (!current || (current as unknown as { returnType?: unknown }).returnType) {
        return false
      }
      if (!env) {
        // No checker here, so a parameter passed through a truthiness check may be a predicate
        return (current as unknown as { params: Node[] }).params.some(
          (param) =>
            param.type === 'Identifier' &&
            node.type === 'Identifier' &&
            param.name === node.name,
        )
      }
      const cached = predicateByFunction.get(current)
      if (cached !== undefined) {
        return cached
      }
      const signature = env.checker.getSignatureFromDeclaration(
        env.nodeMap.get(current) as tsModule.SignatureDeclaration,
      )
      const isPredicate = signature
        ? Boolean(env.checker.getTypePredicateOfSignature(signature))
        : false
      predicateByFunction.set(current, isPredicate)

      return isPredicate
    }

    function findChainRoot(node: AstNode): AstNode {
      let current = node
      while (isLogical(current.parent)) {
        current = current.parent
      }

      return current
    }

    /** Whether only the truthiness of `node` matters where it sits. */
    function isTestPosition(node: AstNode): boolean {
      const { parent } = node
      if (
        parent.type === 'IfStatement' ||
        parent.type === 'WhileStatement' ||
        parent.type === 'DoWhileStatement' ||
        parent.type === 'ForStatement' ||
        parent.type === 'ConditionalExpression'
      ) {
        return parent.test === node
      }
      if (parent.type === 'UnaryExpression') {
        return parent.operator === '!'
      }

      return parent.type === 'ExpressionStatement' || isBooleanCallArgument(node)
    }

    /**
     * Whether `root` is `...(a && b)` in an object, where any falsy `a` spreads the same
     * nothing.
     */
    function isObjectSpreadChain(root: AstNode): boolean {
      return (
        isLogical(root) &&
        root.operator === '&&' &&
        root.parent.type === 'SpreadElement' &&
        root.parent.parent.type === 'ObjectExpression'
      )
    }

    /** Whether nothing but the truthiness of this read of a saved condition matters. */
    function isConditionReference(reference: Scope.Reference): boolean {
      const identifier = reference.identifier as AstNode
      const root = findChainRoot(identifier)
      if (isTestPosition(root)) {
        return true
      }

      return (
        isObjectSpreadChain(root) &&
        identifier.range![1] <= (root as AstNode & { left: Node }).left.range![1]
      )
    }

    function isAssertionArgument(call: Node, argument: AstNode): boolean {
      if (!env || call.type !== 'CallExpression') {
        return false
      }
      const signature = env.checker.getResolvedSignature(
        env.nodeMap.get(call) as tsModule.CallExpression,
      )
      const predicate = signature && env.checker.getTypePredicateOfSignature(signature)

      return (
        predicate?.kind === env.ts.TypePredicateKind.AssertsIdentifier &&
        call.arguments[predicate.parameterIndex] === argument
      )
    }

    /**
     * Whether TypeScript narrows through `root` where it sits, which `Boolean(...)` would end.
     */
    function canPositionNarrow(root: AstNode): boolean {
      const { parent } = root
      if (parent.type === 'SwitchCase') {
        return true
      }
      if (parent.type === 'SequenceExpression') {
        return parent.expressions.at(-1) === root
      }
      if (parent.type === 'BinaryExpression') {
        const other = parent.left === root ? parent.right : parent.left

        return (
          ['===', '!==', '==', '!='].includes(parent.operator) &&
          other.type === 'Literal' &&
          typeof other.value === 'boolean'
        )
      }

      return isAssertionArgument(parent, root)
    }

    /** Whether a later expression can rely on this read narrowing, as `isSet && x.y` does. */
    function canReferenceNarrow(reference: Scope.Reference): boolean {
      let current = reference.identifier as AstNode
      if (isConditionReference(reference)) {
        return true
      }
      const root = findChainRoot(current)
      const isAliased =
        root.parent.type === 'VariableDeclarator' &&
        root.parent.init === root &&
        (root.parent.parent as AstNode & { kind: string }).kind === 'const'
      if (isAliased || canPositionNarrow(root)) {
        return true
      }

      while (isLogical(current.parent)) {
        if (current.parent.left === current) {
          return true
        }
        current = current.parent
      }

      return false
    }

    /**
     * How a saved `const` is used, since TypeScript narrows through it only when it is a plain
     * `const` read as a condition:
     * - `conditions`: every use reads only truthiness, and the `x && ...` form keeps all of
     * them
     * - `mixed`: a use may narrow and another reads the value, so a person picks
     * - `value`: no use can narrow, so it is a value like any other
     */
    function classifySavedUse(root: AstNode): 'conditions' | 'mixed' | 'value' {
      const { parent } = root
      if (parent.type !== 'VariableDeclarator' || parent.init !== root) {
        return 'value'
      }
      const declaration = parent.parent as AstNode & { kind: string }
      const hasAnnotation = Boolean((parent.id as { typeAnnotation?: unknown }).typeAnnotation)
      if (declaration.kind !== 'const' || parent.id.type !== 'Identifier' || hasAnnotation) {
        return 'value'
      }
      const references =
        src.getDeclaredVariables(parent)[0]?.references.filter((ref) => !ref.init) ?? []
      if (!references.some((ref) => canReferenceNarrow(ref))) {
        return 'value'
      }
      const isExported = declaration.parent.type === 'ExportNamedDeclaration'
      const isAllConditions = references.every((ref) => isConditionReference(ref))

      return isAllConditions && !isExported ? 'conditions' : 'mixed'
    }

    /** Whether anything after the check in its chain reads what the check would narrow. */
    function doesRestReadOperand(check: Check, root: AstNode): boolean {
      const names = new Set(
        src
          .getTokens(check.operand)
          .filter(
            (token) =>
              ['Identifier', 'JSXIdentifier'].includes(token.type) || token.value === 'this',
          )
          .map((token) => token.value),
      )

      return src
        .getTokens(root)
        .some((token) => token.range[0] >= check.last.range![1] && names.has(token.value))
    }

    function isBooleanTyped(node: Node): boolean {
      if (!env) {
        return false
      }
      const typeFlags = env.ts.TypeFlags
      const type = env.checker.getTypeAtLocation(env.nodeMap.get(node))
      const members = type.isUnion() ? type.types : [type]

      return members.every(
        (member) => member.flags & (typeFlags.BooleanLiteral | typeFlags.Boolean),
      )
    }

    /** The operand as written in a chain, parens kept, since `(a ?? b) && c` needs them. */
    function readOperandKeepingParens(operand: AstNode): string {
      let start = operand.range![0]
      let end = operand.range![1]
      let before = src.getTokenBefore(operand)
      let after = src.getTokenAfter(operand)
      while (before?.value === '(' && after?.value === ')') {
        start = before.range[0]
        end = after.range[1]
        before = src.getTokenBefore(before)
        after = src.getTokenAfter(after)
      }

      return text.slice(start, end)
    }

    function buildLeafForm(check: Check): string {
      if (check.isMissingCheck) {
        return buildUnaryForm('!', check.operand)
      }

      // Only a comparison can be left of the check's own parens, so these are the operand's
      return readOperandKeepingParens(check.operand)
    }

    function buildUnaryForm(prefix: string, operand: AstNode): string {
      const operandText = src.getText(operand)

      return needsParensUnderUnary(operand)
        ? `${prefix}(${operandText})`
        : `${prefix}${operandText}`
    }

    function buildBooleanForm(operand: AstNode): string {
      const operandText = src.getText(operand)

      return operand.type === 'SequenceExpression'
        ? `Boolean((${operandText}))`
        : `Boolean(${operandText})`
    }

    function getCheckRange(check: Check): Range {
      return [check.first.range![0], check.last.range![1]]
    }

    function buildEdit(range: Range, edits: Edit[]): Edit {
      let result = ''
      let cursor = range[0]
      for (const edit of [...edits].sort((left, right) => left.range[0] - right.range[0])) {
        result += text.slice(cursor, edit.range[0]) + edit.text
        cursor = edit.range[1]
      }

      return { range, text: result + text.slice(cursor, range[1]) }
    }

    function planTernaryFlip(check: Check, ternary: ConditionalExpression): Plan | undefined {
      const question = src.getFirstTokenBetween(
        ternary.test,
        ternary.consequent,
        (token) => token.value === '?',
      )
      const colon = src.getFirstTokenBetween(
        ternary.consequent,
        ternary.alternate,
        (token) => token.value === ':',
      )
      const ternaryRange = ternary.range!
      if (
        !question ||
        !colon ||
        // `x ? (y): T => y : z` trips the parser on the return type's colon
        ternary.alternate.type === 'ArrowFunctionExpression' ||
        src.getCommentsInside(ternary).length > 0
      ) {
        return undefined
      }
      const consequentRange: Range = [
        src.getTokenAfter(question)!.range[0],
        src.getTokenBefore(colon)!.range[1],
      ]
      const alternateRange: Range = [src.getTokenAfter(colon)!.range[0], ternaryRange[1]]
      const testForm = readOperandKeepingParens(check.operand)

      return {
        form: `${testForm} ? ... : ...`,
        edit: buildEdit(ternaryRange, [
          { range: getCheckRange(check), text: testForm },
          { range: consequentRange, text: text.slice(...alternateRange) },
          { range: alternateRange, text: text.slice(...consequentRange) },
        ]),
      }
    }

    /**
     * `...(x && {...})` becomes a ternary, since `{}` spreads the same nothing `false` does.
     */
    function planSpread(check: Check, root: AstNode): Plan | undefined {
      if (
        !isObjectSpreadChain(root) ||
        !isLogical(root) ||
        check.last.range![1] > root.left.range![1]
      ) {
        return undefined
      }
      const operator = src.getFirstTokenBetween(
        root.left,
        root.right,
        (token) => token.value === '&&',
      )!
      const form = buildLeafForm(check)

      return {
        form,
        edit: buildEdit(root.range!, [
          { range: getCheckRange(check), text: form },
          { range: operator.range, text: '?' },
          { range: [root.range![1], root.range![1]], text: ' : {}' },
        ]),
      }
    }

    /**
     * The range of `node`, with the parens around it if it is a returned value, a variable's
     * value or an arrow's body. `Boolean` then reuses them, because Prettier would remove a
     * second pair in two fixes and ESLint can skip one of the two, which leaves a stray `)`.
     */
    function getRangeWithOwnParens(node: AstNode): Range {
      const before = src.getTokenBefore(node)
      const after = src.getTokenAfter(node)
      const isOwnPair =
        before?.value === '(' &&
        after?.value === ')' &&
        ['ReturnStatement', 'VariableDeclarator', 'ArrowFunctionExpression'].includes(
          node.parent.type,
        )

      return isOwnPair ? [before.range[0], after.range[1]] : (node.range as Range)
    }

    /** The rewrite this position takes, the same for every row that uses one. */
    function planRewrite(check: Check): Plan {
      const root = findChainRoot(check.first)
      const isWholeRoot =
        root.range![0] === check.first.range![0] && root.range![1] === check.last.range![1]
      const leafForm = buildLeafForm(check)
      const leafEdit = { range: getCheckRange(check), text: leafForm }

      if (
        check.isMissingCheck &&
        isWholeRoot &&
        root.parent.type === 'ConditionalExpression'
      ) {
        const flip =
          root.parent.test === root ? planTernaryFlip(check, root.parent) : undefined
        // The flip leaves the operand bare as the test, where `!x` never fails TypeScript
        if (flip && judgeTest(check.operand) === 'accepted') {
          return flip
        }
      }
      if (isTestPosition(root)) {
        return { form: leafForm, edit: leafEdit }
      }
      const spread = planSpread(check, root)
      if (spread) {
        return spread
      }
      if (check.isMissingCheck) {
        return { form: leafForm, edit: leafEdit } // `!x` is the same boolean, saved or not
      }

      const savedUse = classifySavedUse(root)
      if (savedUse === 'conditions' && !isWholeRoot) {
        return { form: leafForm, edit: leafEdit }
      }
      if (savedUse !== 'value') {
        return { form: leafForm, blockedBy: 'savedCheck' }
      }

      if (canPositionNarrow(root)) {
        return { form: leafForm, blockedBy: 'narrowCheck' }
      }

      const booleanForm = buildBooleanForm(check.operand)
      if (!isGlobalName(root, 'Boolean')) {
        return { form: booleanForm, blockedBy: 'valueCheck' }
      }
      if (isWholeRoot || !doesRestReadOperand(check, root)) {
        return {
          form: booleanForm,
          edit: { range: getCheckRange(check), text: booleanForm },
          isBooleanWrapped: true,
        }
      }
      if (isBooleanTyped(root)) {
        const range = getRangeWithOwnParens(root)
        const inner = buildEdit(range, [leafEdit]).text
        const isParenthesized = range[0] < root.range![0]

        return {
          form: leafForm,
          edit: { range, text: isParenthesized ? `Boolean${inner}` : `Boolean(${inner})` },
        }
      }

      return { form: booleanForm, blockedBy: 'valueCheck' }
    }

    /**
     * Whether no comment of the rewritten check would be lost, and a statement that now opens
     * with `(` or a similar token does not join the line above it.
     */
    function canApply(edit: Edit, check: Check): boolean {
      const checkStart = src.getFirstToken(check.first)!
      const checkEnd = src.getLastToken(check.last)!
      if (src.commentsExistBetween(checkStart, checkEnd)) {
        return false
      }
      let current: Rule.Node = check.first
      while (
        current.type !== 'ExpressionStatement' &&
        current.parent &&
        current.parent.range![0] >= edit.range[0]
      ) {
        current = current.parent
      }
      const firstChar = edit.text[0] ?? ''

      return !(
        current.type === 'ExpressionStatement' &&
        current.range![0] === edit.range[0] &&
        firstChar !== text[edit.range[0]] &&
        /[([`/+-]/.test(firstChar)
      )
    }

    /** Keeps two tokens apart when a rewrite would glue them, as in `return!!x`. */
    function applyEdit(fixer: Rule.RuleFixer, edit: Edit): Rule.Fix {
      const isGlued =
        /[\w$]/.test(text[edit.range[0] - 1] ?? '') && /[\w$]/.test(edit.text[0] ?? '')

      return fixer.replaceTextRange(edit.range, isGlued ? ` ${edit.text}` : edit.text)
    }

    function reportCheck(check: Check, row: 'truthy' | 'string' | 'doubleNegation'): void {
      const plan = planRewrite(check)
      // A missing check's edit writes `!x` or a flip `planRewrite` judged, others a bare `x`
      const isOperandTested = plan.edit && !plan.isBooleanWrapped
      const testForm = check.isMissingCheck ? 'negated' : 'bare'
      const verdict = isOperandTested ? judgeTest(check.operand, testForm) : 'accepted'
      if (verdict === 'rejected') {
        return
      }
      const edit =
        plan.edit && verdict === 'accepted' && canApply(plan.edit, check)
          ? plan.edit
          : undefined
      const loc = { start: check.first.loc!.start, end: check.last.loc!.end }
      const operand = src.getText(check.operand)

      if (row === 'string') {
        const typeofForm = `${buildUnaryForm('typeof ', check.operand)} ${
          check.isMissingCheck ? '!==' : '==='
        } 'string'`
        const typeofEdit = { range: getCheckRange(check), text: typeofForm }
        context.report({
          loc,
          messageId: 'string',
          data: { missingForm: buildUnaryForm('!', check.operand) },
          suggest: [
            ...(edit
              ? [
                  {
                    messageId: 'suggestTruthy',
                    data: { form: plan.form },
                    fix: (fixer: Rule.RuleFixer) => applyEdit(fixer, edit),
                  },
                ]
              : []),
            ...(canApply(typeofEdit, check)
              ? [
                  {
                    messageId: 'suggestTypeof',
                    data: { form: typeofForm },
                    fix: (fixer: Rule.RuleFixer) => applyEdit(fixer, typeofEdit),
                  },
                ]
              : []),
          ],
        })

        return
      }

      context.report({
        loc,
        messageId:
          plan.blockedBy ??
          (verdict === 'unknown' ? 'doubleNegationUntyped' : undefined) ??
          (check.coversEmptyString ? 'emptyCheck' : row),
        data: { operand, form: plan.form },
        fix: edit ? (fixer) => applyEdit(fixer, edit) : null,
      })
    }

    return {
      BinaryExpression(node) {
        if (!env || consumedLeaves.has(node)) {
          return
        }
        const leaf = readLeaf(node)
        if (!leaf) {
          return
        }
        const check = buildCheck(leaf)
        if (!check.coversUndefined && !check.coversNull) {
          return
        }
        const row = classifyCheck(check, env)
        if (!row || (row === 'string' && !shouldReportStrings)) {
          return
        }
        if (!isInInferredPredicate(node) && !isValidation(check, env)) {
          reportCheck(check, row)
        }
      },

      UnaryExpression(node) {
        const outer = node
        const inner = outer.argument
        if (
          outer.operator !== '!' ||
          !isDoubleNegationInner(inner) ||
          isDoubleNegationInner(inner.argument) ||
          isDoubleNegationInner(outer.parent)
        ) {
          return
        }
        // maninak/no-extra-boolean-cast owns a `!!x` that is the whole test
        if (outer.parent.type !== 'ExpressionStatement' && isTestPosition(outer)) {
          return
        }
        const operand = inner.argument as AstNode
        if (isInInferredPredicate(operand)) {
          return
        }
        reportCheck(
          {
            first: outer,
            last: outer,
            operand,
            isMissingCheck: false,
            coversUndefined: true,
            coversNull: true,
            coversEmptyString: false,
          },
          'doubleNegation',
        )
      },
    }
  },
}

export default noNullishComparison
