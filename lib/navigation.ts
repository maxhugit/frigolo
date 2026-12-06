export const frigoloTabs = {
  Menus: "menus",
  Produits: "produits",
  Commande: "commande",
  "À cuisiner": "a-cuisiner",
} as const;

export type FrigoloTab = keyof typeof frigoloTabs;

export function tabFromUrl(slug: string | string[] | undefined): FrigoloTab {
  return (Object.keys(frigoloTabs) as FrigoloTab[]).find(tab => frigoloTabs[tab] === slug) ?? "Menus";
}
