# Naming and UX options

Drafted 2026-12-08 for discussion. Nothing here is implemented yet.

## Name

The current name, **Content Evidence**, is accurate but flat and collides with legal/e-discovery products. Criteria: says what you get (evidence, not a verdict), memorable, free of "AI detector" implications, available as a Web Store listing and a GitHub repo.

| Option | Why it works | Risk |
| --- | --- | --- |
| **Provenance** (tagline: "Who made this, and what did they say about it") | One word, exactly the field this sits in, reads as a tool not a judgement | Jargon for a general audience; "provenance" apps exist on other stores |
| **Receipts** ("Show me the receipts") | Playful, instantly conveys "evidence, not opinion", memorable icon (a receipt) | Collides with expense apps in search |
| **Disclosed** | Centres the thing users actually get: disclosures and signatures | Slightly passive; weak as a verb on a button |
| **Origin Check** | Plain, descriptive, works internationally | "Check" hints at pass/fail scoring, which we avoid |
| **Made By** | Human, question-shaped, matches YouTube's "How this was made" | Generic in search; needs a strong icon |
| **Evidence Tag** | Keeps the evidence framing, "tag" echoes the label chips in the UI | Two words, mild tech-label feel |

Recommendation: **Receipts** for a consumer audience, **Provenance** if the audience is newsrooms and educators. Either way keep "Content Evidence" as the one-line description so existing docs still make sense.

## UX options

**1. Badge on the toolbar icon (small, high value).** After a check, set a badge: green dot for a found disclosure or valid credentials, grey for nothing found, red for invalid credentials. `chrome.action.setBadgeText` needs no new permission. Clears on tab change. Lets users see the outcome without reopening the popup.

**2. Auto-run on open.** Clicking the toolbar icon is already the user gesture `activeTab` needs, so the popup can run "This page" immediately instead of asking for a second click. Keep the button as "Check again". Cuts the common path from two clicks to one.

**3. Summary line above the cards.** One sentence such as "Byline found, Made with AI label, 2 images without credentials" so the result is readable at a glance before the cards. Cards stay for detail.

**4. Side panel instead of popup.** Chrome's `sidePanel` API keeps results open while the user scrolls the article and survives clicks on the page. Better for image lists and long disclosure quotes; costs one permission and a slightly heavier feel. Could be offered as "Open in side panel" from the popup.

**5. In-page chip beside the byline.** A small injected chip ("Made with AI", "Signed") next to the byline or under the video title, on demand only. Powerful for demos, but it changes the host page and must stay behind an explicit click.

**6. Copy or share evidence.** A "Copy summary" button that produces plain text with sources: useful for fact-checkers posting in Slack or a newsroom CMS. No network involved.

**7. Explain-the-label links.** Already present for YouTube; extend to Content Credentials ("What is a valid signature?") and bylines ("Why a byline isn't proof").

**8. Onboarding card on first run.** Three bullets: what this shows, what it never claims, where the data stays. Dismissable, stored in `localStorage`.

Suggested order: 2, 1, 3 (one afternoon together), then 6 and 7, then evaluate 4 against real usage. Skip 5 unless demos need it.
