import { withRecommendation, type DiagnosticDefinition, type DiagnosticResult } from '../../core/diagnostic/score';
import type { DiagnosticRow } from '../../core/diagnostic/store';
import { costUsd } from '../admin/pricing';

/**
 * The result as the review, the ficha and the draft must show it: the rules'
 * scoring, with the recommendation the reviewer accepted, if any. The stack
 * depends on the recommendation, so it is rebuilt for the new one.
 */
export function effectiveResult(def: DiagnosticDefinition | null, row: Pick<DiagnosticRow, 'answers' | 'result' | 'recommended_override'>): DiagnosticResult {
  const result = withRecommendation(row.result, row.recommended_override);
  if (result === row.result || !def?.stack) return result;
  return { ...result, stack: def.stack(row.answers, result.recommended, { costUsd }) };
}
