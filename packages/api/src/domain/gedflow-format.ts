/** Public format metadata; never copy user-controlled metadata into redacted trees. */
export const gedflowAbout = {
  application: 'GedFlow' as const,
  format: 'GedFlow JSON' as const,
  description: 'An open JSON format for family trees, including people, relationships, and image references.',
  website: 'https://example.com/gedflow/',
};
