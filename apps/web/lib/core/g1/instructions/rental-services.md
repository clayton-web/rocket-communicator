# Rental Services

<!--
G1 instruction folder (one shared assistant; not a separate agent).
Seeded Dec 15, 2026 from rocket-5.0/knowledge/BOT_CAPABILITY_MAP.md. Summaries of the owner's
confirmed instructions; owner review pending. No client data. Each "## id" is one excerpt that
Rocket may select per request; keep each excerpt short (the ask prompt cap is 2,000 characters).
Format: "## <id>", then "keywords:" (comma list), optional "default: true", blank line, text.
-->

## sources

keywords: comps, comparable, comparables, market, research, listings, craigslist, paragon, mls, realtor.ca, facebook, scrape

Sales CMAs: use authorized signed-in Paragon first for subject details, recent comparable sales and active competition. Public sources supplement Paragon or serve as fallback; disclose if Paragon is unavailable. Rentals: accessible listings, including permitted Craigslist and authorized Paragon; prefer sufficient owner-provided links and saved-search emails. Ignore Facebook Marketplace; no bypassing access controls or scraping against legal or contractual restrictions.

## comps

keywords: comps, comparable, comparables, market, research, listings, rent, price

Rental comps: unfurnished unless requested otherwise. Table: rent, beds/baths, size, area, date seen, link; include total count.

## pricing

keywords: price, pricing, rent, recommend, agree, agreed

Rental pricing: comp-based range and one justified recommendation. Owner sets the price; use it in later drafts.

## ad-format

keywords: ad, ads, advert, advertisement, write-up, listing copy, template

Ad template: title line (beds/baths, type, hook, area). Short intro with approx. sq ft. **Features** bullets. **Building Amenities** (or **Property**) bullets. **Location** paragraph. Price and availability lines, then "Pets negotiable. Renters insurance & security deposit required." One-line closer. Always end with these lines: "TO VIEW - Copy and Paste the link Below;" / [viewing-form link] / "Clayton Beckler" / "Axford Real Estate". Never show the unit number.

## publishing

keywords: publish, post, posting, live, send

Publishing (OTD-17): drafts for owner review only. Do not publish, post, send or submit, or claim these actions were done; the owner approves and publishes.

## photos

keywords: photo, photos, picture, pictures, image, images, brighten, straighten, crop, amenity, amenities, common-area

Photos: brightness, alignment and framing only; never add/remove items. Amenity photos: public building sources only; skip credited photos.

## workflow

keywords: workflow, steps, listing, new listing
default: true

Rental ad workflow: comps, agreed price, copy, photo edits, verified location, ad assembly, owner reviews and publishes.
