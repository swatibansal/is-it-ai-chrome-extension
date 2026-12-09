// Registry for right-click requests that background.js hands over through chrome.storage.session.
// Workstream files call registerPending(kind, handler); popup.js runs the handler on open.
// handler(request, tab, ui) returns the array of cards it rendered (or renders progressively via ui).
self.IsItAI = self.IsItAI || {};
self.IsItAI.handlers = self.IsItAI.handlers || {};
self.IsItAI.registerPending = (kind, handler) => { self.IsItAI.handlers[kind] = handler; };
