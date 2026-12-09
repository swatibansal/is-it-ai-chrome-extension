# Privacy

IsItAI runs entirely in your browser.

- **No data leaves your device through this extension.** It has no server, no analytics, and no account.
- **Page access is user-triggered.** The extension reads the current tab only when you click the toolbar icon or choose one of its right-click entries (**Check this passage with IsItAI**, **Verify this image with IsItAI**), using Chrome's `activeTab` permission. It never reads tabs in the background.
- **Right-click requests** (the selected text or the image address, the tab id and a timestamp) are kept for at most a minute in Chrome's session storage so the popup can pick them up, then deleted. Session storage is cleared when Chrome closes and is never synced.
- **Show on page** draws a temporary outline over the finding in the page you are looking at. It changes nothing on the page and removes itself after a few seconds.
- **Right-clicked images** are fetched by the page itself, with the same cookies and cache the page already used to display them, and verified locally. If the page is not allowed to read its own images (some sites are served sandboxed), the extension fetches the image address directly, without cookies, which Chrome permits only for the site you are looking at. Nothing is uploaded. If the host still refuses, the extension says so and suggests saving the file for the Image tab.
- **Article images** are fetched from their original host by the page itself, exactly as the page already did to display them, so the extension can look for embedded Content Credentials. No third party is involved.
- **Image files you choose** are read and verified locally. The Content Credentials verifier (the open-source c2pa-web SDK) runs inside the extension popup and makes no network requests, so the file never leaves your device. If you choose **Open Content Credentials Verify**, a new tab opens on verify.contentauthenticity.org and you decide whether to drop the file there.
- **Pasted YouTube links** are fetched from youtube.com, with cookies omitted, only when you press **Check link** and only after you grant the optional youtube.com permission. Nothing else about you is sent.
- **Reverse image search** is offered only when an image carries no Content Credentials and only for images with a web address. Clicking **Search with Google Lens** or **Search with TinEye** opens that site with the image's address in a new tab; the image file itself is not sent by the extension, and nothing is opened unless you click. Files you choose from your device never get this offer.
- **Links out** (author profiles, YouTube help pages, Verify, reverse search) open only when you click them.
- **Stored data:** the last-selected tab and whether you dismissed the How to use panel, in the extension's own local storage, plus the short-lived right-click request described above.
