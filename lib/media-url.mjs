// Stored media references are Supabase Storage public URLs. Since batch 1 the
// buckets are private: the stored URL is only a reference (bucket + path) and
// display code exchanges it for a short-lived signed URL. Signing is denied
// by storage RLS once the salon is unpublished, which revokes media access.
export function parseStoragePublicUrl(url) {
  if (typeof url !== "string" || !url) return null;
  const match = url.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+?)(?:\?.*)?$/);
  if (!match) return null;
  try {
    return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}

// Resolve display URLs for a list of stored references. `sign(bucket, paths)`
// must return a Map of path -> signed URL (or null). References that are not
// storage URLs, or that cannot be signed (e.g. migration not applied yet and
// the bucket is still public), fall back to the stored URL unchanged.
export async function resolveMediaUrls(urls, sign) {
  const byBucket = new Map();
  for (const url of urls) {
    const parsed = parseStoragePublicUrl(url);
    if (!parsed) continue;
    if (!byBucket.has(parsed.bucket)) byBucket.set(parsed.bucket, new Set());
    byBucket.get(parsed.bucket).add(parsed.path);
  }
  const signed = new Map();
  // Buckets sign in parallel: one round-trip total, not one per bucket.
  await Promise.all([...byBucket].map(async ([bucket, paths]) => {
    try {
      const result = await sign(bucket, [...paths]);
      if (result) for (const [path, signedUrl] of result) signed.set(`${bucket}/${path}`, signedUrl);
    } catch {
      // Fall through to stored URLs.
    }
  }));
  return new Map(urls.map((url) => {
    const parsed = parseStoragePublicUrl(url);
    const resolved = parsed ? signed.get(`${parsed.bucket}/${parsed.path}`) : null;
    return [url, resolved || url];
  }));
}
