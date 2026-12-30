export declare function parseStoragePublicUrl(url: unknown): { bucket: string; path: string } | null;
export declare function resolveMediaUrls(
  urls: string[],
  sign: (bucket: string, paths: string[]) => Promise<Map<string, string> | null>,
): Promise<Map<string, string>>;
