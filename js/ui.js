// Small helpers for drawing the interface.
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = {pencil:'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500',move:'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',bowl:'M3 11h18l-2.2 7.2a1.5 1.5 0 0 1-1.4 1H6.600a1.500 1.500 0 0 1-1.400-1zM7 8c0-2 2-2 2-4M12 8c0-2 2-2 2-4',drop:'M12 3c4 5 6 7.700 6 11a6 6 0 0 1-12 0c0-3.300 2-6 6-11zM9 14.500a3 3 0 0 0 2.500 2.700',walk:'M7 4a4 4 0 0 1 8 0c0 3-3 3-3 6v3M9 13h6v4a3 3 0 0 1-6 0z',pill:'M10 4.500a4.600 4.600 0 0 1 6.500 0l3 3a4.600 4.600 0 0 1-6.500 6.500l-3 5.500a4.600 4.600 0 0 1-6.500-6.500zM8.500 8.500l7 7',home:'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',cal:'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8 3v4M16 3v4',list:'M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01',paw:'M12 12c3 0 5 2.500 5 5 0 3-3 2-5 2s-5 1-5-2c0-2.500 2-5 5-5zM6 9.500v1M9.800 5v1.500M14.200 5v1.500M18 9.500v1',gear:'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',plus:'M12 5v14M5 12h14',check:'M5 12.500l4.500 4.500L19 7.500',off:'M3 3l18 18M5 12a10 10 0 0 1 4-2.400M8.500 15.500a5 5 0 0 1 7 0M13 9a10 10 0 0 1 6 3M12 19h.01',tag:'M7 8a6 6 0 0 0 0 8M10 10a3 3 0 0 0 0 4M17 8a6 6 0 0 1 0 8M14 10a3 3 0 0 1 0 4M12 12h.01',cam:'M4 8h3l2-3h6l2 3h3v11H4zM12 16.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',two:'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 2-5 5-5s4 1 4 3c0-2 1-3 4-3s5 2 5 5',warn:'M12 4l9 16H3zM12 10v4M12 17h.01',tree:'M12 21v-7M12 14c-4 0-6-2-6-5 0-2 1.5-3.500 3-4 .5-1.500 1.700-2 3-2s2.500.5 3 2c1.500.5 3 2 3 4 0 3-2 5-6 5z',box:'M4 10h16l-1.500 9h-13zM7 10V7h10v3M9 14h.01M12 15h.01M15 14h.01',comb:'M4 7h16v4H4zM6 11v6M9.300 11v6M12.600 11v6M16 11v6M19 11v6',star:'M12 4l2.400 5 5.600.7-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9z',bone:'M8 9.500a2.300 2.300 0 1 0-3 2.500 2.300 2.300 0 1 0 3 2.500h8a2.300 2.300 0 1 0 3-2.500 2.300 2.300 0 1 0-3-2.500z',heart:'M12 20C5 15 3.500 12 3.500 9a4.300 4.300 0 0 1 8.500-1.500A4.300 4.300 0 0 1 20.500 9c0 3-1.500 6-8.500 11z'};
export const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] || P.paw}"/></svg>`;
export const DOG = `<svg viewBox="0 0 390 270" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Illustration of a dog, shown until you add a photo"><path fill="#F3C6A8" d="M0 0h390v270H0z"/><circle cx="72" cy="70" r="36" fill="#F8F7F3" opacity=".75"/><path d="M0 190c70-46 130-40 200-16s130 10 190-20v116H0z" fill="#A8C5B0"/><path d="M0 226c90-30 210-10 390-22v66H0z" fill="#7FA68B"/><path d="M118 270c4-62 30-92 78-92s76 30 82 92z" fill="#B9774A"/><path d="M168 270c2-40 10-66 28-66s28 26 30 66z" fill="#F4E6D6"/><path d="M146 186c30 20 72 20 102 0l4 16c-34 22-76 22-110 0z" fill="#203C32"/><circle cx="197" cy="216" r="11" fill="#F8F7F3"/><path d="M197 40c46 0 66 32 66 74s-28 82-66 82-66-40-66-82 20-74 66-74z" fill="#C98555"/><path d="M197 40c-10 20-12 44-8 68h16c4-24 2-48-8-68z" fill="#F4E6D6"/><path d="M144 58c-30-6-48 22-48 58 0 24 12 40 24 38 16-4 18-34 22-54 2-14 6-28 2-42zM250 58c30-6 48 22 48 58 0 24-12 40-24 38-16-4-18-34-22-54-2-14-6-28-2-42z" fill="#7C482B"/><path d="M197 116c26 0 38 18 38 38s-16 36-38 36-38-16-38-36 12-38 38-38z" fill="#F4E6D6"/><path d="M180 130c0-8 34-8 34 0s-10 17-17 17-17-9-17-17z" fill="#252825"/><path d="M197 147v12c0 8-16 10-20 2M197 159c0 8 16 10 20 2" fill="none" stroke="#252825" stroke-width="3.500" stroke-linecap="round"/><path d="M190 168c0 16 14 16 14 0z" fill="#D9776A"/><circle cx="168" cy="102" r="8" fill="#252825"/><circle cx="226" cy="102" r="8" fill="#252825"/><circle cx="171" cy="99" r="2.500" fill="#fff"/><circle cx="229" cy="99" r="2.500" fill="#fff"/></svg>`;
let back = null, timer, toastTimer;
export const sheetOpen = () => !$('shade').hidden;
export function show(html, cls = '') {
  clearTimeout(timer); if (!sheetOpen()) back = document.activeElement;
  const s = $('sheet'); s.className = cls; s.innerHTML = html; s.style.animation = 'none'; void s.offsetWidth; s.style.animation = '';
  $('shade').hidden = false; s.scrollTop = 0;
  const h = s.querySelector('h2'); if (h) { h.id = 'sh'; s.setAttribute('aria-labelledby', 'sh'); }
  s.focus({ preventScroll: true });
}
export function hide() { clearTimeout(timer); $('shade').hidden = true; $('sheet').innerHTML = ''; if (back?.isConnected) back.focus({ preventScroll: true }); }
export function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200); }
export const btn = (a, t, c = '', x = '') => `<button type="button" class="btn ${c}" data-a="${esc(a)}" ${x}>${t}</button>`;
export const hold = (a, t, x = '') => `<button type="button" class="btn first hold" data-hold="${esc(a)}" ${x}><span>${t}</span></button>`;
export const facts = a => `<dl class="facts">${a.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
export const field = (id, label, value = '', x = '') => `<label class="f">${label}<input id="${id}" value="${esc(value)}" autocomplete="off" ${x}></label>`;
export const select = (id, label, opts, value) => `<label class="f">${label}<select id="${id}">${opts.map(([v, n]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
export const area = (id, label, value = '') => `<label class="f">${label}<textarea id="${id}">${esc(value)}</textarea></label>`;
export const tickArt = `<svg viewBox="0 0 120 120" aria-hidden="true"><g class="d">${[0, 1, 2, 3, 4, 5, 6, 7].map(i => `<circle cx="${60 + 66 * Math.cos(i * Math.PI / 4)}" cy="${60 + 66 * Math.sin(i * Math.PI / 4)}" r="${i % 2 ? 4 : 7}"/>`).join('')}</g><circle class="c" cx="60" cy="60" r="46"/><path class="k" d="M40 61l14 14 27-29"/></svg>`;
// Random IDs and codes come from the browser's secure generator.
export function randomId(n = 22, abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789') {
  let s = ''; while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) if (b < 256 - 256 % abc.length && s.length < n) s += abc[b % abc.length]; return s;
}
// Shrinks a photo on the phone so it fits in the free database.
export async function shrink(file) {
  const u = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = u; await im.decode();
    for (let side = 720, q = .75; side > 150; side = Math.round(side * .8), q -= .03) {
      const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const d = c.toDataURL('image/jpeg', q); if (d.length < 90000) return d;
    }
    throw new Error('That photo is too large.');
  } finally { URL.revokeObjectURL(u); }
}
