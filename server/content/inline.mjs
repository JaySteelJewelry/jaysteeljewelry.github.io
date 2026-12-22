/**
 * Inline rich text for Studio content.
 *
 * Everything is HTML-escaped first. The only markup an editor can produce is:
 *   **bold**   *italic*   [label](href)
 * and href must start with "/" (not "//"), "#", "mailto:" or "https://". `{{email}}` expands to the
 * site's contact address from data/content.json, so changing the email does not leave stale copies.
 */
const ALLOWED_HREF = /^(?:\/(?!\/)|#|mailto:|https:\/\/)/;

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline text -> safe HTML for a text node. */
export function renderInline(value, { email = "" } = {}) {
  const text = String(value == null ? "" : value).replace(/\{\{email\}\}/g, email);
  const re = /\*\*([^*]+)\*\*|\*([^*\n]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    out += escapeHtml(text.slice(last, m.index));
    if (m[1] !== undefined) out += "<strong>" + escapeHtml(m[1]) + "</strong>";
    else if (m[2] !== undefined) out += "<em>" + escapeHtml(m[2]) + "</em>";
    else {
      const label = escapeHtml(m[3]);
      const href = m[4];
      if (ALLOWED_HREF.test(href) && !/["'<>\s]/.test(href)) out += '<a href="' + escapeHtml(href) + '">' + label + "</a>";
      else out += label; // a refused href never becomes a link
    }
    last = re.lastIndex;
  }
  return out + escapeHtml(text.slice(last));
}

/** Plain text for attributes (<meta content>, <title>): escaped, no markup. */
export function renderPlain(value, { email = "" } = {}) {
  return escapeHtml(String(value == null ? "" : value).replace(/\{\{email\}\}/g, email));
}

/** Read a dotted path ("pages.home.brand.material") out of the content object. */
export function lookup(obj, dotted) {
  return String(dotted)
    .split(".")
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
