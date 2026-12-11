import { z } from 'zod';
import { SemanticYamlSchema } from './schema';

// The Semantic layer page's field hints: the .describe() text of
// SemanticYamlSchema, so the form says what the schema (and the generated
// config docs) say.

/** The first description on `schema` or the wrappers (default, optional, array) under it, and what they wrap. */
function unwrap(schema: z.ZodType): { description?: string; inner: z.ZodType } {
  let description = schema.description;
  let inner = schema;
  for (;;) {
    if (inner instanceof z.ZodDefault || inner instanceof z.ZodOptional || inner instanceof z.ZodNullable) inner = inner.unwrap() as z.ZodType;
    else if (inner instanceof z.ZodArray) inner = inner.element as z.ZodType;
    else break;
    description ??= inner.description;
  }
  return { description, inner };
}

/** The description of a top-level semantic.yaml key, or of a field of its items (or of its mapping). */
export function semanticHint(key: string, field?: string): string | undefined {
  const top = (SemanticYamlSchema.shape as Record<string, z.ZodType>)[key];
  if (!top) return undefined;
  const { description, inner } = unwrap(top);
  if (field === undefined) return description;
  if (!(inner instanceof z.ZodObject)) return undefined;
  const child = (inner.shape as Record<string, z.ZodType>)[field];
  return child ? unwrap(child).description : undefined;
}
