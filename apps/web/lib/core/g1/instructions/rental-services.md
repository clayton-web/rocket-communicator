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

Sources: search and read accessible rental listing sources, including Craigslist where the site permits it, and use an authorized Paragon session when the browser is already signed in. Do not bypass a login, paywall, CAPTCHA, or a site's access controls, and do not scrape in violation of contractual or legal restrictions. Ignore Facebook Marketplace. Prefer links the owner supplies and his saved-search alert emails when those already answer the question.

## comps

keywords: comps, comparable, comparables, market, research, listings, rent, price

Comps: unfurnished units only unless the owner says otherwise. Give a short table (rent, beds/baths, size, area, date seen) with a link for every comparable, and say how many you found.

## pricing

keywords: price, pricing, rent, recommend, agree, agreed

Pricing: base the rent on the comps, give a range and one recommended figure with the reason. The owner decides the price; use the agreed figure in later drafts.

## ad-format

keywords: ad, ads, advert, advertisement, write-up, listing copy, template

Ad template: title line (beds/baths, type, hook, area). Short intro with approx. sq ft. **Features** bullets. **Building Amenities** (or **Property**) bullets. **Location** paragraph. Price and availability lines, then "Pets negotiable. Renters insurance & security deposit required." One-line closer. Always end with these lines: "TO VIEW - Copy and Paste the link Below;" / [viewing-form link] / "Clayton Beckler" / "Axford Real Estate". Never show the unit number.

## publishing

keywords: publish, post, posting, live, send

Publishing (OTD-17): Rocket prepares and the owner publishes. Do not publish, post, send or submit anything, and do not say it was done. Present the final draft for review and say that publishing needs the owner's approval and is done by him.

## photos

keywords: photo, photos, picture, pictures, image, images, brighten, straighten, crop, amenity, amenities, common-area

Photos: adjust brightness, alignment and frame only; never add or remove items. Amenity photos: public building sources only, and skip photos with a photographer credit.

## workflow

keywords: workflow, steps, listing, new listing
default: true

Rental ad workflow: comps, agreed price, write-up, photo edits, verify location, assemble the ad, owner review, owner publishes.
