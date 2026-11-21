/**
 * Reading a replay id out of a link.
 *
 * A saved replay's link looks like `https://replay.pokemonshowdown.com/gen9randombattle-2701773375`.
 * A replay uploaded as private carries an extra secret part, for example
 * `gen9randombattle-2701773375-abcdefghijklmnopqrstuvwxyz0123456pw`, and the id
 * used to fetch it must keep that part.
 */

/**
 * Extracts the replay id from a link or a bare id.
 *
 * @param text - A replay link, a link with a trailing `.json` or `?` query, or an id.
 * @returns The id, or `null` if the text does not look like a replay.
 */
export function replayIdFromLink(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? '';
  const last = withoutQuery.split('/').filter((part) => part !== '').pop() ?? '';
  const id = last.replace(/\.(json|log)$/i, '');
  return /^[a-z0-9]+-\d+(-[a-z0-9]+)?$/i.test(id) ? id : null;
}
