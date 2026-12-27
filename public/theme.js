// Loaded before anything is drawn, so that those who chose the light theme don't see the dark one first. See `theme` in main.ts.
try { if (localStorage.getItem('theme') === 'light') document.documentElement.classList.add('light'); } catch { /* storage is optional */ }
