import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyPlatformClass, loadKeycaps } from './platform';
import { reportUncaught } from './reportUncaught';
import './styles/global.css';
import './styles/shell.css';
import './styles/sources.css';
import './styles/character.css';
import './styles/compendium.css';
import './styles/combat.css';
import './styles/tv.css';
import './styles/music.css';
import './styles/editors.css';
import './styles/notes.css';
import './styles/tools.css';
import './styles/map.css';
// What the phone page and the player console share, after global and map as on the phone page.
import '../playerUi/web.css';
import './styles/responsive.css';

/**
 * The renderer's entry point for both windows: it loads the stylesheets in cascade order, marks
 * the document with the platform (ADR 0006) before anything renders, sends errors nothing caught
 * to the log (ADR 0079), and mounts `App`, which picks the console or the player from the hash
 * route (ADR 0002). Nothing else happens here.
 */

applyPlatformClass();
// Errors nothing caught go to the app's log (ADR 0079); without this a packaged build loses them.
reportUncaught(window, (where, detail) => window.trifold.app.reportError(where, detail));

const container = document.getElementById('root');
if (!container) throw new Error('missing #root element');

// Combos show the labels on this keyboard's keys (ADR 0106); a layout switched later is read
// again when the window comes back.
window.addEventListener('focus', () => void loadKeycaps());
void loadKeycaps().finally(() =>
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
