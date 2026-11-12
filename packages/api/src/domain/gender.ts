import { z } from "zod";

/** GedFlow values, shared by the editor, interchange format, and API. */
export const genderValues = ["U", "F", "M", "NB", "O"] as const;
export const genderSchema = z.enum(genderValues);
export type Gender = z.infer<typeof genderSchema>;
export const genderLabels: Record<Gender, string> = {
  U: "Unknown", F: "Female", M: "Male", NB: "Non-binary", O: "Other",
};

export function normalizeGender(value: unknown): Gender {
  const parsed = genderSchema.safeParse(typeof value === "string" ? value.trim().toUpperCase() : value);
  return parsed.success ? parsed.data : "U";
}
