/* Copies a rule from another plugin with its reports passed through a filter. */

import type { Rule } from 'eslint'

/**
 * Builds a copy of `rule` that hands each report to the filter `createFilter` makes for the
 * file, then reports what the filter returns, or nothing when it returns `undefined`.
 */
export function filterRuleReports(
  rule: Rule.RuleModule,
  createFilter: (
    context: Rule.RuleContext,
  ) => (descriptor: Rule.ReportDescriptor) => Rule.ReportDescriptor | undefined,
): Rule.RuleModule {
  return {
    ...rule,
    create(context) {
      const filter = createFilter(context)
      // ESLint freezes the context, so the copy inherits from it and shadows only `report`
      const filteredContext = Object.create(context, {
        report: {
          value(descriptor: Rule.ReportDescriptor) {
            const kept = filter(descriptor)
            if (kept) {
              context.report(kept)
            }
          },
        },
      }) as Rule.RuleContext

      return rule.create(filteredContext)
    },
  }
}
