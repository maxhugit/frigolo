import { productSearchText, type ShoppingLine } from "./domain";

export const shoppingAisles = {
  produce: "Fruits et légumes",
  bakery: "Boulangerie",
  butcher: "Boucherie et volaille",
  fish: "Poissonnerie",
  deli: "Charcuterie et traiteur",
  dairy: "Crèmerie et œufs",
  seasoning: "Sel, épices et condiments",
  pantry: "Épicerie salée",
  sweets: "Épicerie sucrée",
  drinks: "Boissons",
  home: "Hygiène et entretien",
  other: "Autres articles",
  frozen: "Surgelés",
} as const;
export type ShoppingAisle = keyof typeof shoppingAisles;

const rules: [ShoppingAisle, RegExp][] = [
  ["frozen", /\b(surgelee?s?|congelee?s?|glaces?|sorbets?)\b/],
  ["home", /\b(lessives?|adoucissant|liquide vaisselle|savons?|shampooing|dentifrice|papier toilette|eponges?)\b/],
  ["seasoning", /^(sel|poivre)\b|\b(epices?|paprika|curcuma|cumin|cannelle|moutarde|vinaigre|ail semoule|herbes de provence|sauce soja|huile d['’]olive|huile de tournesol)\b/],
  ["pantry", /\b(conserves?|lentilles seches|pates alimentaires|spaghettis?|riz|semoule|farine|pois chiches|haricots secs|coulis)\b/],
  ["sweets", /\b(chocolat|confiture|pate a tartiner|miel|biscuits?|sucre|cafe|cereales)\b/],
  ["deli", /\b(jambons?|saucissons?|lardons?|pates? de campagne|rillettes|saumon fume|surimi|quiches?)\b/],
  ["bakery", /\b(pains?|baguettes?|croissants?|brioches?)\b/],
  ["dairy", /\b(beurre|lait|yaourts?|creme fraiche|fromages?|cheddar|emmental|mozzarella|oeufs?|œufs?|skyr)\b/],
  ["butcher", /\b(bœuf|boeuf|poulets?|dinde|veau|porc|agneau|steaks?|escalopes?)\b/],
  ["fish", /\b(saumon|cabillaud|crevettes?|thon|truite|sardines?|moules)\b/],
  ["drinks", /^(eau|jus|vin|biere)\b|\b(sodas?|limonade|jus d['’]orange)\b/],
  ["produce", /\b(brocolis?|carottes?|pommes?|poires?|tomates?|courgettes?|concombres?|oignons?|echalotes?|salades?|epinards?|bananes?|oranges?|citrons?|champignons?|fruits?|legumes?)\b/],
];

export function aisleFor(line: ShoppingLine) {
  const product = productSearchText(line.product?.name ?? "");
  const label = productSearchText(line.label);
  return rules.find(([, match]) => match.test(product) || match.test(label))?.[0];
}

export function groupShoppingLines(lines: ShoppingLine[], suggestions: Record<string, ShoppingAisle> = {}) {
  const groups = new Map<ShoppingAisle, ShoppingLine[]>();
  for (const line of lines) {
    const aisle = aisleFor(line) ?? suggestions[line.key] ?? "other";
    const list = groups.get(aisle) ?? [];
    list.push(line);
    groups.set(aisle, list);
  }
  return (Object.keys(shoppingAisles) as ShoppingAisle[]).flatMap(aisle => {
    const items = groups.get(aisle);
    return items ? [{ aisle, lines: items }] : [];
  });
}
