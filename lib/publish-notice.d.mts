export type BilingualNotice = { ar: string; en: string };

export declare const PUBLISH_NOTICES: {
  published: BilingualNotice;
  unpublished: BilingualNotice;
  unpublishedCacheWarning: BilingualNotice;
  publishedCacheWarning: BilingualNotice;
};

export declare function publishErrorNotice(message: string): BilingualNotice;

export declare function localizeNotice(
  notice: BilingualNotice | null,
  lang: "ar" | "en",
): string;
