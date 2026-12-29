// Facebook's labels, turned into numbers and names. No phone needed, so all of it is unit tested.
import { sameCaption } from "./posting.ts";
import type { parseScreen } from "../screen-check.ts";

export type Node = ReturnType<typeof parseScreen>[number];

const NUMBER = String.raw`\d+(?:[.,\s]\d+)*`;
const UNIT = String.raw`milhar\(es\)|milhares|milhar|milhões|milhão|millones|millón|thousand|million|billion|mil|mi|[kKmMbB]`;
const COUNT = new RegExp(String.raw`(${NUMBER})\s*(?:(${UNIT})(?![\p{L}]))?`, "u");

/**
 * Case matters: Portuguese uses "m" for thousands and "M" for millions.
 * Null when there's no number in the text.
 */
export function parseCount(text: string): number | null {
  const match = text.replace(/[\u00a0\u202f]/g, " ").match(COUNT);
  if (!match) return null;
  const unit = match[2];
  const scale = !unit ? 1
    : /^(milhar|milhares|milhar\(es\)|mil|thousand|[kK]|m)$/.test(unit) ? 1e3
      : /^(b|B|billion)$/.test(unit) ? 1e9 : 1e6;
  const digits = match[1].trim();
  const value = Math.round(Number(unit ? digits.replace(/\s/g, "").replace(",", ".") : digits.replace(/[.,\s]/g, "")) * scale);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Portugal's app writes "793 m" (thousand) on screen but labels it "793 M reações", the same as
 * millions. A reel can't have more reactions than views, which usually settles it; if not, null
 * is better than a number 1000 times off.
 */
export function parseReactions(label: string, views: number): number | null {
  const count = parseCount(label);
  if (count === null || !/\d\s*M\s+reações/.test(label.replace(/[\u00a0\u202f]/g, " "))) return count;
  return count > views ? count / 1000 : null;
}

const REACTIONS = /^\d.*\s(reactions?|reaç(ão|ões)|reacci(ón|ones))$/i;
const COMMENTS = /^\d.*\s(comments?|comentários?|comentarios?)$/i;
const SHARES = /^(share|partilhar|compartilhar|compartir),\s*\d/i;
const SAVES = /^(save|guardar|salvar),.*\d/i;
const OWNER = /^(.+), (definição de privacidade|configuração de privacidade|privacy setting|configuración de privacidad)\b/i;
/** The full-screen player: "Reel", or "Reel de <creator>" when opened from a search or a profile. */
const SURFACE = /^reel( (de|by|from) .+)?$/i;

const label = (n: Node) => (n.desc || n.text).trim();

/** What a full-screen reel shows. Null when no reel is open. */
export function reelDetails(nodes: Node[], views: number) {
  const at = nodes.findIndex((n) => SURFACE.test(n.desc.trim()) && n.box[3] - n.box[1] > 1.2 * (n.box[2] - n.box[0]));
  if (at < 0) return null;
  const surface = nodes[at];
  const around = nodes[at - 1];
  const wrapped = around && around.box.join() === surface.box.join() ? around.desc.trim() : "";
  // The caption is the label of the box around the player. Facebook may put a title of its own before it.
  const caption = wrapped.split(/\n(?:Descrição|Description|Descripción)\n/).pop()!.trim();
  // Not the caption ("100 comments" isn't a count), nor the next reel's, shown below the player.
  const labels = nodes.filter((n) => n.box[1] < surface.box[3]).map(label).filter((l) => l !== caption && l !== wrapped);
  const find = (re: RegExp) => labels.find((l) => re.test(l));
  const count = (re: RegExp) => { const l = find(re); return l ? parseCount(l) : null; };
  const reactions = find(REACTIONS);
  return {
    owner: find(OWNER)?.match(OWNER)?.[1].trim() ?? null,
    caption,
    likes: reactions ? parseReactions(reactions, views) : null,
    comments: count(COMMENTS), shares: count(SHARES), saves: count(SAVES),
  };
}

// "Reel número 4, …", and "Reel afixado número 1, …" for a pinned one. The other languages are guesses.
const TILE = /^(?:pinned )?reel (?:(?:afixado|fixado|fijado|anclado|pinned) )?(?:número|numero|number|#)?\s*(\d+), (.+)$/i;
export type Tile = { index: number; /** Null when the count can't be read. */ views: number | null; box: Node["box"] };

/** Reels on a profile grid. The number drawn on the tile is more exact than its label. */
export function reelTiles(nodes: Node[]): Tile[] {
  const tiles: Tile[] = [];
  for (const n of nodes) {
    const match = n.desc.match(TILE);
    // On your own profile a reel is listed twice: the button and the picture in it.
    if (!match || tiles.some((t) => t.index === Number(match[1]))) continue;
    const [x1, y1, x2, y2] = n.box;
    const drawn = nodes.find((m) => m !== n && /^\d/.test(m.text) && m.box[0] >= x1 && m.box[1] >= y1 && m.box[2] <= x2 && m.box[3] <= y2);
    // Exactly a thousand is written without a number: "mil reproduções".
    const views = parseCount(drawn?.text ?? match[2]) ?? (/^mil\b/i.test(match[2]) ? 1000 : null);
    tiles.push({ index: Number(match[1]), views, box: n.box });
  }
  return tiles;
}

/** The name in a profile's header: the first button that has text but no label. */
export const profileName = (nodes: Node[]): string | null =>
  nodes.find((n) => n.cls === "android.widget.Button" && n.text.trim() && !n.desc)?.text.trim() ?? null;

/** A header count such as "2 M" next to " seguidores", or null when Facebook doesn't show it. */
export function headerCount(nodes: Node[], words: RegExp): number | null {
  const at = nodes.findIndex((n) => words.test(n.text.trim()));
  if (at > 0) {
    const value = nodes[at - 1].text.trim();
    if (/^\d/.test(value)) return parseCount(value);
  }
  const whole = nodes.map(label).find((l) => /^\d/.test(l) && words.test(l.replace(/^[\d.,\s\u00a0]+\S*?\s+/, "").trim()));
  return whole ? parseCount(whole) : null;
}

const OTHER_COUNTS = /(following|a seguir|seguindo|seguidos|siguiendo|posts?|publica(ções|ção|ciones|ción)|reels?|v[ií]deos?)$/i;

/** A count in the profile's header, above `bottom`, whose word isn't known. Facebook just leaves out zeros, so this is how to tell "none" from "not understood". */
export function unknownCount(nodes: Node[], bottom: number): string | null {
  return nodes.filter((n) => n.box[1] < bottom).map(label)
    .find((l) => l.length <= 40 && /^\d[\d.,]*\s.*\p{L}{3,}$/u.test(l) && !OTHER_COUNTS.test(l)) ?? null;
}

const NOT_A_PROFILE = /^(create|criar|crear|add|adicionar|añadir|agregar|log ?in|iniciar|entrar|see all|ver tod[oa]s|go to|aceder ao|ir (a|para)|manage|gerir|gerenciar|administrar)\b/i;
// "my_shop, Conta INSTAGRAM", "Conta do Instagram", "Instagram account". Whole words after the comma, so a page called "Ana, Instagram Tips" stays.
const OTHER_APP = /,\s*(conta|cuenta)?\s*(d[eoa]\s+)?(instagram|whatsapp|threads)(\s+account)?\s*(,|$)/i;
// "2 notificações", "9+ notifications", "2 novas notificações", "1 new notification".
const NOTIFICATIONS = /,\s*\d+\+?\s*([^\s,]+\s+)?notifi[^,]*$/i;

/**
 * Profiles and pages in the switcher sheet, top to bottom, the active one included. Instagram accounts are
 * listed there too; those are left out. `twice`: another profile has the same name, so the name can't tell them apart.
 */
export function switcherRows(nodes: Node[], screenWidth: number): { name: string; twice: boolean; box: Node["box"] }[] {
  const rows: { name: string; twice: boolean; box: Node["box"] }[] = [];
  for (const n of nodes) {
    const [x1, y1, x2, y2] = n.box;
    const text = n.desc.trim();
    if (!text || x2 - x1 < screenWidth * 0.8 || y2 - y1 < 80 || NOT_A_PROFILE.test(text) || OTHER_APP.test(text)) continue;
    const name = text.replace(NOTIFICATIONS, "").trim();
    const known = rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (!known) rows.push({ name, twice: false, box: n.box });
    // A box inside the same row is the same profile again; one below it is another profile.
    else if (y1 >= known.box[3] || y2 <= known.box[1]) known.twice = true;
  }
  return rows;
}

export function reelIdentity(link: string): { platformVideoId: string; url: string } {
  const url = new URL(link);
  if (url.protocol !== "https:" || !(url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com"))) {
    throw new Error("The copied link is not a Facebook reel");
  }
  const id = url.pathname.match(/^\/reel\/(\d+)\/?$/)?.[1];
  if (!id) throw new Error("Facebook did not expose a permanent reel link");
  return { platformVideoId: id, url: `https://www.facebook.com/reel/${id}` };
}

/** Up to three pinned reels come before the newest one. */
export const PINNED = 3;

/**
 * Whether `after` is `before` with one new reel captioned `caption` added at the front or behind the pinned ones.
 * Both are captions in grid order. `before` must reach past the pinned reels and not end on `caption`, or be the
 * whole grid; `after` is read one reel further. Then an old reel with this caption can't pass for the new one.
 */
export function hasNewReel(before: string[], after: string[], caption: string): boolean {
  if (after.length !== before.length + 1) return false;
  for (let at = 0; at <= Math.min(PINNED, before.length); at++) {
    if (sameCaption(after[at], caption) && before.every((c, i) => c === after[i < at ? i : i + 1])) return true;
  }
  return false;
}
