# Privacy

AI Content Tagger runs entirely in your browser.

- **No data leaves your device through this extension.** It has no server, no analytics, and no account.
- **Page access is user-triggered.** The extension reads the current tab only when you click **Check this page**, using Chrome's `activeTab` permission. It never reads tabs in the background.
- **Article images** are fetched from their original host by the page itself, exactly as the page already did to display them, so the extension can look for embedded Content Credentials. No third party is involved.
- **Image files you choose** are read and verified locally. The Content Credentials verifier (the open-source c2pa-web SDK) runs inside the extension popup and makes no network requests, so the file never leaves your device. If you choose **Open Content Credentials Verify**, a new tab opens on verify.contentauthenticity.org and you decide whether to drop the file there.
- **Pasted YouTube links** are fetched from youtube.com, with cookies omitted, only when you press **Check link** and only after you grant the optional youtube.com permission. Nothing else about you is sent.
- **Links out** (author profiles, YouTube help pages, Verify) open only when you click them.
- **Stored data:** only the last-selected tab in the popup, kept in the extension's own local storage.
