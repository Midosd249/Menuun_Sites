export declare function evaluatePublishReadiness(input: {
  salon: {
    name_ar?: string | null; slug?: string | null; phone?: string | null;
    whatsapp?: string | null; address_ar?: string | null; city?: string | null;
    logo_url?: string | null;
  } | null;
  services?: Array<{ is_active?: boolean }>;
  team?: Array<{ is_active?: boolean }>;
  hours?: Array<{ is_closed?: boolean; opens_at?: string | null; closes_at?: string | null }>;
}): { canPublish: boolean; blockers: string[]; warnings: string[] };
