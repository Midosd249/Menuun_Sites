# Salon demo content and media

The public salon page reads the replaceable demo catalog from `app/s/[slug]/salon-demo-content.ts`.

## Replaceable content

- `DEMO_SERVICES`: Arabic and English names/descriptions, durations, starting prices, and service photo sources.
- `GROOM_PACKAGE`: featured package copy, inclusions, duration, price, and image.
- `OUR_WORK_IMAGES`: six portfolio entries, each with Arabic/English alt text and category labels.
- `LOCATION_IMAGES`: separate Atelier, Oasis and Rose Studio closing/location images, each with Arabic/English alt text and focal-position metadata; `LOCATION_IMAGE` remains the Atelier fallback.
- `DEMO_CONTACT`: demo phone/WhatsApp, fictional Riyadh address, map destination, and hours.

For the demo slugs `atelier-*`, `oasis-*`, and `rose-*`, the presentation catalog is intentionally used so all three theme previews remain consistent. Stored service IDs are retained when present so those services can still use the existing booking RPC. If a catalog item has no stored service ID, its CTA uses WhatsApp rather than submitting a fabricated service ID to the database. The groom package similarly uses the current booking flow only if a real stored groom service exists; otherwise it opens WhatsApp.

## Demo data notice (internal only)

The Riyadh address and business hours are fictional presentation data, and the supplied phone number is demo contact data. They have not been verified as a real salon branch. Do not present this content as a verified business listing. Public UI intentionally avoids internal development notes.

## Image source and reuse status

The fallback image URLs in the content module use `images.unsplash.com` photo URLs with responsive width/quality parameters. Each theme has a distinct closing/location image; when the owner has uploaded gallery media, the final uploaded image can be used as the closing image and is excluded from the portfolio to avoid immediate repetition. They are used under the Unsplash License, which generally permits free commercial and personal use; individual images can still have separate trademark, privacy, or publicity considerations. Check the exact image and its context before using it for a real business.

- License: https://unsplash.com/license
- Reference for open-source booking patterns (not copied into this project): https://github.com/letsopencals/template-frisor — MIT-licensed template according to the project's published documentation.
- Additional reference implementation reviewed for patterns only: https://github.com/Ekwugha/barberShop — verify the repository's current LICENSE before copying any code.

No third-party source code was copied into this implementation. Theme-specific styling and existing Supabase booking logic remain part of this repository.

## Atelier 09 Pexels set (2026-12-31, preview before seeding)

Licensed Pexels photos (Pexels License: free commercial/personal
use, attribution not required; https://www.pexels.com/license/).
Downloaded, visually checked, converted to WebP (1200px, q80) and
committed as Base64 text assets (`.webp.b64`, decoded by the seed
script) under `public/assets/demo/atelier-09/` — the snapshot
push channel is text-only.
Photographer names could not be retrieved from the photo pages, so
attribution is by photo URL. Two frames show a visible "WAHL"
barber cape logo (3998402, 3998404) — trademark stays with its
owner; replace those two if a brand-free set is preferred.

| Role | Pexels ID | Local file |
| --- | --- | --- |
| Hero | [4625620](https://www.pexels.com/photo/4625620/) | hero-4625620.webp |
| Location | [13138476](https://www.pexels.com/photo/13138476/) | location-13138476.webp |
| Services 1–6 | 4351726, 7697280, 12302334, 7697486, 7447123, 7576013 | service-N-<id>.webp |
| Our work 1–8 | 4625626, 4625632, 7697286, 10003357, 4422102, 9992816, 5853394, 10317439 | work-N-<id>.webp |
| Team 1–3 | 19664892, 7697268, 30298229 | team-N-<id>.webp |

### Seeding (NOT applied — preview first)

`scripts/seed-atelier-demo-media.mjs` is dry-run by default: it
inventories the demo salon's current media/services/team and prints
the plan, writing nothing. Applying requires Ahmed's preview
approval plus `MENUUN_DEMO_SEED_CONFIRM=atelier-09` and a
service-role key in the environment. It uploads the WebP files,
updates `image_url` only on services/barbers (by sort order),
inserts hero/location/gallery `media_assets` with alt
"صورة توضيحية تجريبية" / "Illustrative demo photo", deactivates old
rows of those kinds (never deletes rows or files), and never
touches appointments/bookings.

The public page shows a small visible demo badge for `atelier-09`
("صالون تجريبي — صور توضيحية"); unfinished-copy filtering
(`isUnfinishedCopy`) is unchanged.
