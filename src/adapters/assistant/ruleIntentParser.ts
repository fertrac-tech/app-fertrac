/**
 * IntentParser por reglas: corre en el dispositivo, sin red ni llaves. Los índices (corrector y
 * entidades) se construyen una vez por sincronización del catálogo con `reindex`.
 */
import type { Product } from '@/domain/product';
import { synonymsTag, type RemoteSynonym } from '@/domain/assistant/remoteSynonyms';
import { buildRuleIndexes, parseWithRules, type ParseContext, type ParseResult, type RuleIndexes } from '@/domain/assistant/rules';
import { LEXICON_VERSION, RULESET_VERSION, SPELLING_VERSION } from '@/domain/assistant/versions';
import type { IntentParser } from '@/ports';

export class RuleIntentParser implements IntentParser {
  readonly id = 'rules' as const;
  readonly version: string;
  private indexes: RuleIndexes;

  /** @param synonyms sinónimos remotos (hoja SINONIMOS); se filtran con vetSynonyms. */
  constructor(products: readonly Product[], private readonly synonyms: readonly RemoteSynonym[] = []) {
    this.indexes = buildRuleIndexes(products, synonyms);
    this.version = `rules@${RULESET_VERSION}+spelling@${SPELLING_VERSION}+lexicon@${LEXICON_VERSION}${synonymsTag(this.indexes.spelling.synonymsAccepted)}`;
  }

  /** Reconstruye los índices tras sincronizar el catálogo. */
  reindex(products: readonly Product[]): void {
    this.indexes = buildRuleIndexes(products, this.synonyms);
  }

  async parse(text: string, ctx: ParseContext): Promise<ParseResult> {
    return parseWithRules(text, ctx, this.indexes);
  }
}
