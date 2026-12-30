export declare function normalizeDigits(text: unknown): string;
export declare function validateAssistantAnswer(
  answer: string,
  salon: {
    phone?: string | null;
    whatsapp?: string | null;
    timezone?: string | null;
    services?: Array<{
      name_ar?: string | null; name_en?: string | null;
      price_sar?: number | string; duration_minutes?: number | string;
    }>;
  },
  options?: { verifiedSlots?: Array<string | { starts_at: string; barber_name?: string; service_name?: string }> },
): { ok: boolean; reasons: string[] };
