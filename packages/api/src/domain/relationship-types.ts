import { z } from 'zod';

export const relationshipPathPatterns = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'long-dashed', label: 'Long dash' },
  { value: 'dash-dot', label: 'Dash–dot' },
  { value: 'dash-dot-dot', label: 'Dash–dot–dot' },
] as const;

export const relationshipTypeDefinitionSchema = z.object({
  id: z.string().max(100).regex(/^custom:[a-zA-Z0-9_-]+$/, 'Custom relationship type IDs must start with custom:'),
  label: z.string().trim().min(1).max(100),
  type: z.enum(['partner', 'parent_child', 'guardian', 'other']),
  pathStyle: z.object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a six-digit hex color').optional(),
    width: z.number().min(1).max(6).optional(),
    lineStyle: z.enum(['solid', 'dashed', 'dotted', 'long-dashed', 'dash-dot', 'dash-dot-dot']).optional(),
  }).strict().optional(),
}).strict();

export const relationshipTypeDefinitionsSchema = z.array(relationshipTypeDefinitionSchema).max(100).superRefine((definitions, context) => {
  if (new Set(definitions.map(definition => definition.id)).size !== definitions.length) {
    context.addIssue({ code: 'custom', message: 'Relationship type IDs must be unique' });
  }
});

export type RelationshipTypeDefinition = z.infer<typeof relationshipTypeDefinitionSchema>;
