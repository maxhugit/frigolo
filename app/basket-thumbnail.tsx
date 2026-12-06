"use client";

import Image from "next/image";
import { ShoppingBag, Utensils } from "lucide-react";
import { useState } from "react";

export function BasketThumbnail({ image, recipe = false }: { image?: string; recipe?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className="cart-thumbnail" data-recipe={recipe || undefined} aria-hidden="true">
    {image && !failed ? <Image src={image} alt="" width={64} height={64} unoptimized onError={() => setFailed(true)} />
      : recipe ? <Utensils size={20} /> : <ShoppingBag size={20} />}
  </span>;
}
