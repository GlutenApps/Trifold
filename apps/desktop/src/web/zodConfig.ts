import { config } from 'zod';

// The page's policy allows no eval (main/table/http.ts): Zod is told so, and does not try
// `new Function` to find out, which the browser reports as an error each time. Its own module,
// imported first, so this runs before any module that loads with the page parses a schema.
config({ jitless: true });
