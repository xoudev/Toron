/** Retire en tête et en fin tout caractère de `chars`. Une boucle : /^-+|-+$/ devient quadratique sur une longue suite. */
export function trimChars(text: string, chars: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text[start]!)) start += 1;
  while (end > start && chars.includes(text[end - 1]!)) end -= 1;
  return text.slice(start, end);
}

/** Texte réduit à des mots ASCII séparés par des tirets, accents retirés (noms de fichiers, URL). */
export function asciiSlug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .join('-')
    .toLowerCase();
}

/**
 * Slug d'URL d'un tenant (/t/[slug]/…, RM §5.1) : minuscules ASCII,
 * accents retirés, séparateurs normalisés en tirets. Pure et testée.
 */
export function slugifyTenantName(name: string): string {
  return asciiSlug(name).slice(0, 48);
}
