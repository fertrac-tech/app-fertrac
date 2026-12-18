/**
 * IntentParser por reglas: corre en el dispositivo, sin red ni llaves. Los índices (corrector y
 * entidades) se construyen una vez por sincronización del catálogo con `reindex`.
 */
import type { Product } from '@/domain/product';
import { buildRuleIndexes, parseWithRules, type ParseContext, type ParseResult, type RuleIndexes } from '@/domain/assistant/rules';
import { LEXICON_VERSION, RULESET_VERSION, SPELLING_VERSION } from '@/domain/assistant/versions';
import type { IntentParser } from '@/ports';

export class RuleIntentParser implements IntentParser {
  readonly id = 'rules' as const;
  readonly version = `rules@${RULESET_VERSION}+spelling@${SPELLING_VERSION}+lexicon@${LEXICON_VERSION}`;
  private indexes: RuleIndexes;

  constructor(products: readonly Product[]) {
    this.indexes = buildRuleIndexes(products);
  }

  /** Reconstruye los índices tras sincronizar el catálogo. */
  reindex(products: readonly Product[]): void {
    this.indexes = buildRuleIndexes(products);
  }

  async parse(text: string, ctx: ParseContext): Promise<ParseResult> {
    return parseWithRules(text, ctx, this.indexes);
  }
}
