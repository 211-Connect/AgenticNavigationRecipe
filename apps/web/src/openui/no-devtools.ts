// In development, @openuidev/react-lang mounts an "OpenUI Inspect" button over the page
// unless this flag is already set. The demo keeps its corner clear. Production builds never
// include the inspector. Import this before anything from @openuidev/react-lang.
(globalThis as Record<symbol, unknown>)[Symbol.for('openui.devtools.autoMount')] = true;

export {};
