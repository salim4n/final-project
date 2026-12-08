import type { Context } from "hono";
import { z } from "zod";
import { PublicError } from "./errors.js";
import { Profile } from "./tools/types.js";

// Ce que les routes acceptent. Les messages passent par le corps JSON, pas par l'adresse :
// une adresse finit dans les journaux, et un profil contient des données de santé.

export const MAX_LENGTH = 2000;

const threadId = z.string("threadId est obligatoire.").min(1, "threadId est vide.").max(100, "threadId est trop long.");
const message = z
  .string("message est obligatoire.")
  .max(MAX_LENGTH, `message dépasse ${MAX_LENGTH} caractères.`)
  .refine((text) => text.trim() !== "", "message est vide.");

// Une décision vise un appel précis, par son identifiant
const Decision = z.discriminatedUnion(
  "type",
  [
    z.object({ id: z.string("id est obligatoire."), type: z.literal("approve") }),
    z.object({
      id: z.string("id est obligatoire."),
      type: z.literal("reject"),
      reason: z.string("reason est un texte.").max(200, "reason dépasse 200 caractères.").optional(),
    }),
  ],
  'Chaque décision a un type : "approve" ou "reject".',
);
export type Decision = z.infer<typeof Decision>;

const NOT_JSON = "Le corps de la requête doit être un objet JSON.";
const decisions = z.array(Decision, "decisions est une liste.").min(1, "decisions est vide.");
export const CreateBody = z.object({ message }, NOT_JSON);
export const ContinueBody = z.object({ threadId, message }, NOT_JSON);
export const DecisionsBody = z.object({ threadId, decisions }, NOT_JSON);

// Lit et contrôle le corps : 400 et un message clair s'il ne correspond pas
export async function readBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!result.success) throw new PublicError(result.error.issues[0].message, 400);
  return result.data;
}

// Nomme les champs en cause, sans répéter leurs valeurs : ce sont des données de santé
export async function readProfile(c: Context): Promise<z.infer<typeof Profile>> {
  const result = Profile.safeParse(await c.req.json().catch(() => undefined));
  if (result.success) return result.data;
  const fields = new Set(result.error.issues.map(({ path }) => path.join(".")));
  if (fields.has("")) throw new PublicError(NOT_JSON, 400);
  throw new PublicError(`Profil invalide. Champs en cause : ${[...fields].join(", ")}. Les limites sont dans GET /nutrition-plan/example.`, 400);
}
