export declare function normalizeDigits(text: unknown): string;
export declare function validateAssistantAnswer(
  answer: string,
  salon: {
    phone?: string | null;
    whatsapp?: string | null;
    services?: Array<{ price_sar?: number | string; duration_minutes?: number | string }>;
  },
): { ok: boolean; reasons: string[] };
