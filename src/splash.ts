/** Fades out and removes the placeholder that index.html paints before the app has loaded. */
export function releaseSplash() {
  const el = document.getElementById('splash');
  if (!el) return;
  el.classList.add('sp-out');
  setTimeout(() => el.remove(), 200);
}
