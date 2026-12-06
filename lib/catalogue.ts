import type { Suggestion } from "./domain";

export const suggestions: Suggestion[] = [
  { title: "Porridge banane et myrtilles", moment: "Matin", calories: 390, minutes: 12, vegetarian: true, image: "/recettes/1.webp", steps: ["Mélanger l’avoine et le lait dans une casserole.", "Faire cuire à feu doux 5 à 7 min en remuant.", "Répartir dans les bols et ajouter les rondelles de banane et les myrtilles."], ingredients: [
    { name: "Flocons d’avoine", quantity: 55, unit: "g" }, { name: "Bananes", quantity: 100, unit: "g" }, { name: "Myrtilles", quantity: 45, unit: "g" }, { name: "Lait", quantity: 150, unit: "ml" },
  ] },
  { title: "Tartines avocat et œufs", moment: "Matin", calories: 420, minutes: 15, vegetarian: true, image: "/recettes/2.webp", steps: ["Cuire les œufs 7 min dans l’eau bouillante, puis les rafraîchir et les écaler.", "Griller le pain et écraser l’avocat à la fourchette.", "Étaler l’avocat sur le pain, ajouter les œufs coupés et assaisonner."], ingredients: [
    { name: "Pain complet", quantity: 90, unit: "g" }, { name: "Avocats", quantity: 85, unit: "g" }, { name: "Œufs", quantity: 2, unit: "pièce" },
  ] },
  { title: "Curry pois chiches et épinards", moment: "Midi", calories: 490, minutes: 25, vegetarian: true, image: "/recettes/3.webp", steps: ["Faire cuire le riz selon le paquet.", "Égoutter les pois chiches et les faire revenir avec un peu d’huile et de curry.", "Ajouter le lait de coco et les épinards. Laisser mijoter 12 min et servir avec le riz."], ingredients: [
    { name: "Pois chiches", quantity: 160, unit: "g" }, { name: "Riz", quantity: 65, unit: "g" }, { name: "Épinards", quantity: 90, unit: "g" }, { name: "Lait de coco", quantity: 80, unit: "ml" },
  ] },
  { title: "Spaghettis bolognaise", moment: "Midi", calories: 640, minutes: 30, vegetarian: false, image: "/recettes/4.webp", steps: ["Cuire les spaghettis dans l’eau salée selon le paquet.", "Faire revenir le bœuf dans une poêle et le séparer à la spatule.", "Ajouter les tomates, assaisonner et laisser mijoter 15 min. Mélanger avec les pâtes."], ingredients: [
    { name: "Spaghettis", quantity: 95, unit: "g" }, { name: "Bœuf haché", quantity: 125, unit: "g" }, { name: "Tomates concassées", quantity: 120, unit: "g" },
  ] },
  { title: "Poulet rôti et légumes", moment: "Soir", calories: 610, minutes: 45, vegetarian: false, image: "/recettes/5.webp", steps: ["Préchauffer le four à 200 °C et couper les légumes en morceaux.", "Mélanger les légumes avec un peu d’huile, saler et disposer autour du poulet.", "Rôtir 35 à 45 min selon la taille des morceaux, jusqu’à cuisson à cœur."], ingredients: [
    { name: "Poulet", quantity: 170, unit: "g" }, { name: "Pommes de terre", quantity: 190, unit: "g" }, { name: "Carottes", quantity: 125, unit: "g" },
  ] },
  { title: "Colin, brocolis et pommes de terre", moment: "Soir", calories: 460, minutes: 30, vegetarian: false, image: "/recettes/6.webp", steps: ["Préchauffer le four à 200 °C. Cuire les pommes de terre en morceaux à l’eau salée.", "Mettre le colin dans un plat, ajouter un filet d’huile et du citron si disponible, puis enfourner selon l’emballage.", "Cuire les brocolis à la vapeur et servir avec le poisson et les pommes de terre."], ingredients: [
    { name: "Colin", quantity: 150, unit: "g" }, { name: "Brocolis", quantity: 160, unit: "g" }, { name: "Pommes de terre", quantity: 200, unit: "g" },
  ] },
];

export const sampleProducts = [
  { id: "demo-1", name: "Lait demi-écrémé UHT", format: "Brique · 1 L", cents: 112, unitPrice: "1,12 €/L" },
  { id: "demo-2", name: "Lait demi-écrémé UHT", format: "Pack · 6 × 1 L", cents: 648, unitPrice: "1,08 €/L" },
  { id: "demo-3", name: "Lait demi-écrémé", format: "Bouteille · 50 cl", cents: 79, unitPrice: "1,58 €/L" },
  { id: "demo-4", name: "Pommes Gala", format: "Sachet · 1 kg", cents: 279, unitPrice: "2,79 €/kg" },
  { id: "demo-5", name: "Yaourts nature au lait entier", format: "Pack · 12 × 125 g", cents: 295, unitPrice: "1,97 €/kg" },
  { id: "demo-6", name: "Lessive liquide", format: "Bidon · 1,5 L", cents: 650, unitPrice: "4,33 €/L" },
].map((p, index) => ({ ...p, image: `/produits/${index + 1}.webp` }));
