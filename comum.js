// Transforma texto em texto "inofensivo" antes de colocá-lo dentro de innerHTML (evita XSS).
window.esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
