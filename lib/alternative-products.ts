import { productKey, productSearchText, sameProduct, type Product } from "./domain";

const families: { query: string; match: RegExp; forms?: readonly string[] }[] = [
  { query: "lessive", match: /\blessives?\b/, forms: ["liquide", "poudre", "capsules", "feuilles"] },
  { query: "adoucissant", match: /\b(adoucissant|assouplissant)\b/, forms: ["concentre", "liquide"] },
  { query: "liquide vaisselle", match: /\bliquide vaisselle\b/ },
  { query: "lait", match: /\blait\b/, forms: ["demi-ecreme", "entier", "ecreme", "sans lactose"] },
  { query: "beurre", match: /\bbeurre\b/, forms: ["demi-sel", "doux", "sale"] },
  { query: "yaourt", match: /\byaourts?\b/, forms: ["nature", "vanille"] },
  { query: "jambon", match: /\bjambons?\b/, forms: ["cuit", "cru", "fume"] },
  { query: "farine", match: /\bfarine\b/, forms: ["ble", "sarrasin", "riz", "mais"] },
  { query: "huile", match: /\bhuile\b/, forms: ["olive", "tournesol", "colza"] },
  { query: "café", match: /\bcafe\b/, forms: ["grains", "moulu", "capsules", "soluble"] },
];

function words(text: string) {
  return text.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) ?? [];
}

function productWords(name: string) {
  const tokens = words(name);
  if (tokens.length < 2) return tokens;
  const firstMixed = tokens.findIndex(word => word !== word.toLocaleUpperCase("fr"));
  return firstMixed > 0 ? tokens.slice(firstMixed) : tokens;
}

export function equivalentSearch(label: string, selected: Product | null, ingredient: boolean) {
  if (ingredient || !selected) return { query: label, broader: words(label).slice(0, 1).join(" "), score: () => 0 };
  const name = productSearchText(selected.name);
  const family = families.find(item => item.match.test(name));
  const forms = family?.forms?.filter(form => new RegExp(`\\b${form}\\b`).test(name)) ?? [];
  const tokens = productWords(selected.name).slice(0, 3);
  const broader = family?.query ?? tokens.slice(0, 2).join(" ");
  const query = family ? [family.query, ...forms].join(" ") : tokens.join(" ");
  return {
    query: query || label,
    broader,
    score(product: Product) {
      const candidate = productSearchText(product.name);
      if (family && !family.match.test(candidate)) return -1;
      const matchingForms = forms.filter(form => new RegExp(`\\b${form}\\b`).test(candidate)).length;
      const candidateWords = new Set(words(candidate));
      const overlap = tokens.filter(word => candidateWords.has(productSearchText(word))).length;
      return matchingForms * 5 + overlap;
    },
  };
}

export function isDifferentOffer(product: Product, selected: Product | null) {
  if (!selected) return true;
  if (sameProduct(product, selected) || productKey(product) === productKey(selected)) return false;
  return !selected.auchanOffer || selected.auchanOffer.productId !== product.auchanOffer?.productId;
}
