# Chrome Web Store listing

**Name:** AI Content Tagger

**Summary (132 chars max):** See where evidence of AI use comes from: bylines, publisher and YouTube disclosures, and Content Credentials. No scores, no uploads.

**Description:**

AI Content Tagger shows what a page, video or image actually says about how it was made, and where that statement comes from.

- Articles: the publisher's byline and author profile, any explicit AI-use disclosure, publisher AI badges, and whether article images carry Content Credentials (C2PA).
- YouTube: the uploader's "How this was made" disclosure, in any language, with its scope, from the current tab or from a pasted link.
- Images: whether a file embeds Content Credentials, with a hand-off to Content Credentials Verify for signature validation.

Every result is labelled Signed provenance, Platform disclosure, Attribution or Unknown, with a source link and the scope it applies to. The extension never scores content or guesses percentages: a missing disclosure is reported as missing, not as proof of anything.

Everything runs locally. The page is read only when you click the toolbar icon, and nothing is sent to a server. A badge on the icon tells you at a glance whether a disclosure, a signed image, or invalid credentials were found.

**Category:** Productivity. **Language:** English.

**Permission justification:**
- `activeTab`: read the current tab only after the user clicks the toolbar button.
- `scripting`: inject the read-only inspector into that tab.
- `https://www.youtube.com/*` (optional, requested on first use of the Link tab): fetch the public watch page of a pasted YouTube link to read its disclosure label.

**Single purpose:** Surface provenance and disclosure evidence for the content the user is looking at.
