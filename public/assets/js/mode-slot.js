// Puts the light/dark switch into #mode-slot on simple pages
import { modeToggle } from './theme.js';
document.getElementById('mode-slot')?.replaceWith(modeToggle());
