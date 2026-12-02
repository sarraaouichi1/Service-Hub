import { z } from "zod";

/** One partner's Account Manager, as an administrator enters it. */
export const accountManagerInputSchema = z.object({
  partner: z.string().trim().min(1, "Choose or type the partner").max(120),
  name: z.string().trim().min(1, "Enter the account manager's name").max(80),
  email: z.string().trim().pipe(z.email("Enter a valid email address, e.g. name@scheidt-bachmann.de")),
});
export type AccountManagerInput = z.infer<typeof accountManagerInputSchema>;

/**
 * Hosts a Teams channel webhook lives on: Workflows (Power Automate) and the
 * older incoming-webhook connectors. Anything else is refused, so the setting
 * can't be pointed at an arbitrary server.
 */
const TEAMS_HOSTS = [/\.logic\.azure\.com$/i, /\.powerplatform\.com$/i, /\.webhook\.office\.com$/i, /^outlook\.office\.com$/i];

export const teamsWebhookSchema = z.object({
  webhookUrl: z.string().trim().refine((value) => {
    if (value === "") return true;
    // Parsed by hand: this package compiles without DOM or Node typings, so URL isn't declared.
    const match = /^https:\/\/([a-z0-9.-]+)(?::\d{1,5})?(?:[/?#]|$)/i.exec(value);
    return Boolean(match) && !/\s/.test(value) && TEAMS_HOSTS.some((host) => host.test(match![1]!));
  }, "Paste the webhook link Teams gave you — it starts with https:// and ends in logic.azure.com, powerplatform.com or webhook.office.com"),
});

export const testEmailSchema = z.object({
  to: z.string().trim().pipe(z.email("Enter a valid email address")),
});
