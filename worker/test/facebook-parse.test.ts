// Labels copied from a real phone (Facebook in Portuguese) unless noted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasNewReel, headerCount, parseCount, parseReactions, profileName, reelDetails, reelIdentity, reelTiles, switcherRows, unknownCount, type Node } from "../src/platforms/facebook-parse.ts";
import { findBlock } from "../src/screen-check.ts";

const n = (cls: string, text: string, desc: string, box: Node["box"]): Node =>
  ({ tag: cls, cls: `android.widget.${cls}`, text, desc, id: "", pkg: "com.facebook.katana", box });

test("reads counts: lowercase m is thousands, uppercase M is millions", () => {
  const cases: [string, number | null][] = [
    ["198 comentários", 198], ["Partilhar, 2,8 m partilhas", 2800], ["17,1 m", 17100], ["2 M", 2e6], ["2 milhões seguidores", 2e6],
    ["17 milhar(es) reproduções", 17000], ["1.234", 1234], ["1\u00a0234", 1234], ["Partilhar", null],
    // English, Spanish and Brazilian wording, not seen on a phone yet.
    ["1.2K", 1200], ["3.4M", 3.4e6], ["12 mil", 12000], ["1,5 mi", 1.5e6], ["12 more comments", 12], ["5 minutos", 5],
  ];
  for (const [text, value] of cases) assert.equal(parseCount(text), value, text);
});

test("doesn't take thousands of reactions for millions", () => {
  assert.equal(parseReactions("793 M reações", 5_000_000), 793_000);
  assert.equal(parseReactions("2 M reações", 50_000_000), null);
  assert.equal(parseReactions("56 reações", 900), 56);
  assert.equal(parseReactions("2M reactions", 50_000_000), 2e6);
});

test("reads an open reel", () => {
  const full: Node["box"] = [0, 0, 1080, 2105];
  const screen = [
    n("ViewGroup", "", "Rooster built different #chicken", full), n("Button", "", "Reel", full), n("FrameLayout", "", "Vídeo", full),
    n("Button", "", "Ver reels de Farm Clips", [33, 1901, 132, 2000]),
    n("Button", "Farm Clips, definição de privacidade Público. Ver perfil", "Farm Clips, definição de privacidade Público. Ver perfil", [155, 1900, 697, 1948]),
    n("Button", "", "13 M reações", [948, 1425, 1080, 1491]), n("Button", "", "177 comentários", [948, 1491, 1080, 1660]),
    n("Button", "", "Partilhar, 1 m partilhas", [948, 1660, 1080, 1829]), n("Button", "", "Guardar, guardado 893 vezes", [948, 1829, 1080, 1998]),
  ];
  assert.deepEqual(reelDetails(screen, 500_000), { owner: "Farm Clips", caption: "Rooster built different #chicken", likes: 13000, comments: 177, shares: 1000, saves: 893 });
  assert.equal(reelDetails([n("ViewGroup", "", "Receitas com peras\n\nDescrição\nVamos falar\nsobre peras", full), ...screen.slice(1)], 1)?.caption, "Vamos falar\nsobre peras");
  assert.equal(reelDetails(screen.slice(3), 1), null);
});

test("reads a profile", () => {
  const screen = [
    n("Button", "", "Rui Costa", [33, 842, 1047, 917]), n("ViewGroup", "Rui Costa ", "Rui Costa ", [275, 842, 805, 917]),
    n("Button", "Rui Costa", "", [276, 842, 789, 917]),
    n("Button", "", "2 milhões seguidores", [297, 983, 553, 1052]), n("ViewGroup", "2 M", "2 M", [297, 994, 357, 1041]), n("ViewGroup", " seguidores", " seguidores", [357, 994, 542, 1041]),
    n("ViewGroup", "281", "281", [576, 994, 636, 1041]), n("ViewGroup", " a seguir", " a seguir", [636, 994, 772, 1041]),
    n("Button", "", "Reel número 1, 17 milhar(es) reproduções", [0, 1516, 360, 2155]), n("ViewGroup", "17,1 m", "17,1 m", [33, 2086, 325, 2119]),
    n("Button", "", "Reel número 4, 122 milhar(es) reproduções", [0, 2155, 360, 2270]),
  ];
  assert.equal(profileName(screen), "Rui Costa");
  assert.equal(headerCount(screen, /^seguidores$/), 2e6);
  assert.equal(headerCount(screen, /^a seguir$/), 281);
  assert.equal(headerCount(screen, /^amigos$/), null);
  assert.deepEqual(reelTiles(screen).map((t) => [t.index, t.views]), [[1, 17100], [4, 122000]]);
});

test("lists Facebook profiles only, not the Instagram accounts beside them", () => {
  const rows = switcherRows([
    n("Button", "", "Ignorar", [474, 1186, 606, 1230]), n("ViewGroup", "", "Ana Silva", [44, 1274, 1036, 1450]),
    n("ViewGroup", "", "My Shop, 2 notificações", [44, 1450, 1036, 1626]),
    n("Button", "", "Criar Página do Facebook", [44, 1450, 1036, 1626]),
    n("ViewGroup", "", "my_shop, Conta INSTAGRAM, 4 notificações", [44, 1763, 1036, 1945]),
    n("Button", "", "Adicionar WhatsApp", [44, 1945, 1036, 2121]),
  ], 1080);
  assert.deepEqual(rows.map((r) => r.name), ["Ana Silva", "My Shop"]);
});

test("accepts only permanent Facebook reel links", () => {
  assert.deepEqual(reelIdentity("https://www.facebook.com/reel/1234567890123456/?rdid=x"), { platformVideoId: "1234567890123456", url: "https://www.facebook.com/reel/1234567890123456" });
  for (const bad of ["https://www.facebook.com/share/r/1Ab2C3dE4F/", "https://facebook.com.evil.test/reel/1", "http://www.facebook.com/reel/1"]) assert.throws(() => reelIdentity(bad), bad);
});

test("spots Facebook checkpoints and logouts (guessed wording)", () => {
  const kind = (text: string) => findBlock(`<android.widget.TextView package="com.facebook.katana" class="android.widget.TextView" text="${text}" bounds="[0,0][100,50]" />`, "com.facebook.katana")?.kind ?? null;
  for (const t of ["We suspended your account", "Confirma que és tu", "A tua conta está bloqueada", "You're temporarily blocked"]) assert.equal(kind(t), "account_warning", t);
  assert.equal(kind("Criar nova conta"), "logged_out");
  for (const t of ["Em que estás a pensar?", "Editar perfil", "Criar história"]) assert.equal(kind(t), null, t);
});

test("counts a reel on your own profile once", () => {
  const box: [number, number, number, number] = [360, 1475, 720, 2115];
  const tiles = reelTiles([
    n("Button", "", "Reel número 1, 0 reproduções", box),
    n("ImageView", "", "Reel número 1, 0 reproduções", [361, 1475, 719, 2111]),
    n("ViewGroup", "0", "0", [438, 2045, 458, 2078]),
  ]);
  assert.deepEqual(tiles, [{ index: 1, views: 0, box }]);
  const views = (label: string) => reelTiles([n("Button", "", `Reel número 11, ${label}`, box)]).map((t) => t.views);
  assert.deepEqual(reelTiles([n("Button", "", "Reel afixado número 2, 817 milhar(es) reproduções", box)]), [{ index: 2, views: 817_000, box }]);
  assert.deepEqual([views("mil reproduções"), views("3,1 milhar(es) reproduções"), views("sem dados")], [[1000], [3100], [null]]);
});

test("only a reel that was added counts as the new one", () => {
  const yes = (before: string[], after: string[]) => assert.equal(hasNewReel(before, after, "new"), true, `${before} -> ${after}`);
  const no = (before: string[], after: string[]) => assert.equal(hasNewReel(before, after, "new"), false, `${before} -> ${after}`);
  yes([], ["new"]);
  yes(["a", "b", "c", "d"], ["new", "a", "b", "c", "d"]);
  yes(["p1", "p2", "p3", "a"], ["p1", "p2", "p3", "new", "a"]);
  yes(["new"], ["new", "new"]);
  yes(["p1", "p2", "p3", "new", "a"], ["p1", "p2", "p3", "new", "new", "a"]);
  // Nothing was added: the list is only read one reel further, and that one is old.
  no(["a", "b", "c", "d"], ["a", "b", "c", "d", "new"]);
  no(["p1", "p2", "p3", "new", "a"], ["p1", "p2", "p3", "new", "a", "new"]);
  no(["new"], ["new"]);
  no(["a"], ["other", "a"]);
  no([], []);
});

test("notices two Facebook profiles with the same name", () => {
  const row = (name: string, y: number) => n("ViewGroup", "", name, [44, y, 1036, y + 176]);
  const twice = (...rows: Node[]) => switcherRows(rows, 1080).map((r) => [r.name, r.twice]);
  assert.deepEqual(twice(row("Ana Silva", 1000), row("Shop", 1176), row("ana silva, 2 notificações", 1352)), [["Ana Silva", true], ["Shop", false]]);
  assert.deepEqual(twice(row("Ana Silva", 1000), n("ViewGroup", "", "Ana Silva", [60, 1010, 1020, 1160])), [["Ana Silva", false]]);
});

test("a caption that looks like a count or a warning is just a caption", () => {
  const full: Node["box"] = [0, 0, 1080, 2105];
  const reel = reelDetails([
    n("ViewGroup", "", "100 comments", full), n("Button", "", "Reel", full), n("Button", "", "100 comments", [33, 1902, 904, 1956]),
    n("Button", "", "7 comentários", [948, 1491, 1080, 1660]), n("View", "", "55 reactions", [165, 2194, 754, 2224]),
  ], 900);
  assert.equal(reel?.comments, 7);
  assert.equal(reel?.likes, null);
  const field = '<android.widget.AutoCompleteTextView package="com.facebook.katana" class="android.widget.AutoCompleteTextView" text="Confirm your identity" bounds="[0,0][100,50]" />';
  assert.equal(findBlock(field, "com.facebook.katana"), null);
});

test("reads switcher names with other wording (guessed)", () => {
  const rows = ["Ana, 9+ notificações", "Shop, 2 novas notificações", "Bar, 1 new notification", "x, Conta do Instagram, 2 notificações", "y, Instagram account", "Go to Accounts Center", "Entrar noutra conta", "Ana, Instagram Tips"]
    .map((desc, i) => n("ViewGroup", "", desc, [44, i * 200, 1036, i * 200 + 176]));
  assert.deepEqual(switcherRows(rows, 1080).map((r) => r.name), ["Ana", "Shop", "Bar", "Ana, Instagram Tips"]);
});

test("notices a profile count it doesn't understand", () => {
  const at = (text: string, y = 900) => [n("Button", "", text, [0, y, 500, y + 50])];
  assert.equal(unknownCount(at("12 seguaces"), 1200), "12 seguaces");
  for (const known of ["3 publicações", "281 a seguir", "2 M", "Editar perfil"]) assert.equal(unknownCount(at(known), 1200), null, known);
  assert.equal(unknownCount(at("12 seguaces", 1500), 1200), null);
});
