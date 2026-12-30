// Address of the Node server, for when these pages are hosted somewhere else (like GitHub Pages).
// Example: 'wss://bodyshot.onrender.com'. Empty means "the server that sent this page".
export const SERVER = location.hostname.endsWith('github.io') ? 'wss://bodyshot.onrender.com' : '';
