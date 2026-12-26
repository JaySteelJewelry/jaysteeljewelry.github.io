# JAY STEEL JEWELRY — product brief

**Prepared:** December 21, 2026  
**Owner:** JAY STEEL JEWELRY (Jacksonville, FL)  
**Scope:** The public digital flagship at `jaysteeljewelry.github.io`.

## 1. The situation

The old site answered one question well — "what is the next market?" — and little else. The storefront looked
like a placeholder: no visible collection, no product story, no explanation of the materials, and no useful
page once the last public stop passed. The online shop is intentionally closed, so the site has to create value
without checkout.

There are three audiences:

1. **The local shopper** who saw a reel or heard about a market and wants to know where to find JAY STEEL next.
2. **The online browser** who wants to see the pieces, understand what they are made of, and ask about one.
3. **The returning fan** who wants new dates and first looks without checking Instagram every day.

## 2. Product promise

> See the jewelry. Find the next market. Stay in touch until then.

The product is a **collection-first brand flagship with a market finder built in**. It works on a static host,
needs no login, sets no cookies and loads no third-party code.

## 3. What we built from scratch

| Area | What a visitor gets |
| --- | --- |
| Brand | A new graphite-and-champagne identity using local Cormorant and Montserrat fonts, with light and dark themes. |
| Home (`/`) | The landing page (the old `/links/` content, moved to the root): brand mark, link tiles, social grid, "Find us at" calendar with season subscription, share row and email. `/links/` no longer exists. |
| Collection (`/collection/`) | Six pieces with real product video, materials, details, category filters and an email inquiry for each piece. No cart, no prices, no checkout. |
| Markets (`/markets/`) | Next stop with countdown, full upcoming list, the complete past season archive, calendar subscriptions and email signup. |
| The Circuit (`/circuit/`) | The existing installable, offline market app now handles the off-season with a season recap and a clear next step. |
| Menu & theme | A full-screen hamburger menu (numbered editorial rows, Contact, JAY STEEL HQ), with the dark/light toggle in the top bar on every page. |
| Studio visibility | Every page has Published and Show in menu switches in `/admin/`; unpublishing deletes the public page (its URL 404s) and hides every link to it. |
| Privacy & accessibility (`/privacy/`) | Plain-English data policy, unsubscribe route and an accessibility commitment. |
| Shop (`/shop/`) | Stays closed and `noindex`. It points visitors to the collection and markets instead of pretending to sell. |

## 4. Rules that shaped the build

- **The shop stays closed.** No public page links to `/shop/`, and no page shows a price or a Buy button.
- **Venue and city only.** No street address appears in the feed, page, calendar, maps link or social caption.
- **No "handmade", no "wholesale".** Those words are not used anywhere.
- **No phone number, no `tel:` or `sms:` links.**
- **One source for market rules.** Every page uses `assets/events-core.js`: approval gate, exclusions, validation
  and calendar builders live in one file.
- **No tracking.** No analytics, cookies, advertising pixels, third-party fonts or third-party scripts. Theme and
  Circuit shortlist data stay in the browser's local storage.
- **No build step.** Plain HTML, CSS and ES modules on Node 22+. The only dev dependency is PGlite for the
  existing outbox SQL check.

## 5. Experience design

- **Editorial, not template-like.** Cormorant display type, champagne metal, graphite ground, generous spacing,
  numbered sections and real product motion.
- **Mobile first.** One-hand navigation, 44px tap targets, no horizontal page overflow, safe-area padding.
- **Accessible by default.** Skip links, landmarks, visible focus, native disclosure elements for FAQ, readable
  contrast, reduced-motion support and silent product videos that sit beside real text.
- **Fast by design.** Six web-sized 4:5 reel clips total about 3 MB, with lightweight posters shown first. Videos
  play only while on screen. Fonts are local and self-hosted.
- **Honest states.** When the season has no dates ahead, the pages say so and show where we have been. If the
  signup API is not configured (GitHub Pages), the form hands the address to the visitor's own mail app.

## 6. Business capabilities

| Capability | Status |
| --- | --- |
| Collection discovery | Live as a lookbook with email inquiry. |
| Market discovery | Live: next stop, calendar, season archive, Circuit app. |
| Audience capture | Form posts to `/api/subscribe` when the API and database are configured; otherwise opens a pre-filled email. |
| Product inquiry | Pre-filled email per piece; no form submission stored on the site. |
| Calendar subscriptions | Apple Calendar, Google Calendar and `.ics` download, built from the same feed. |
| Shop and payments | Backend exists (server-priced orders, PayPal capture, webhooks, outbox). Storefront stays off until inventory and environment variables are ready. |
| SEO and sharing | Canonicals, Open Graph, Twitter cards, schema.org Event for the next market, generated sitemap. |
| Trust and compliance | Privacy and accessibility page, unsubscribe by email, no trackers. |

## 7. Measures of success

- Share of market-page visitors who open Apple Calendar, Google Calendar or the `.ics` file.
- Email signups completed through the API, plus mail-app handoffs when the API is not configured.
- Inquiry emails sent from collection pieces.
- Circuit installs and "My season" saves.
- Core Web Vitals on mobile and zero security or privacy regressions in the test suite.

No analytics product is installed, so these are measured from host and mail logs, not from visitor tracking.

## 8. Deliberate non-goals

- No online checkout while pricing cannot be owned by the server.
- No stock counts, reviews or scarcity claims we cannot stand behind.
- No account system, chat widget, pop-up or newsletter tracking pixels.
- No new third-party service without a clear operational need.

## 9. Next releases

1. **Reopen the shop** once inventory is loaded: seed Postgres, set environment variables, add the server-priced
   PayPal storefront and real product prices.
2. **Email delivery provider** so the list can actually send market notes and unsubscribe links automatically.
3. **Operator view** for subscribers, orders and webhook delivery health, using the same database.
4. **Alerts that reach a person** when freshness or smoke checks fail, not only a GitHub run annotation.
5. **More collection media** only when it shows real, available pieces; the lookbook is intentionally limited to
   the six pieces the shop can stand behind today.
