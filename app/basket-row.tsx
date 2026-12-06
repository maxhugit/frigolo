"use client";

import { ChevronRight, X } from "lucide-react";
import { BasketThumbnail } from "./basket-thumbnail";

export function BasketRow({ title, detail, image, recipe, editLabel, edit, remove, pending }: {
  title: string; detail: string; image?: string; recipe?: boolean; editLabel?: string;
  edit?: () => void; remove?: () => void; pending?: boolean;
}) {
  const contents = <>
    <BasketThumbnail key={image} image={image} recipe={recipe} />
    <span className="cart-copy"><strong>{title}</strong><span className="muted small">{detail}</span></span>
  </>;
  return <li className="cart-line">
    {edit ? <button type="button" className="cart-meal" disabled={pending} aria-label={editLabel} onClick={edit}>
      {contents}<ChevronRight className="cart-chevron" size={16} aria-hidden="true" />
    </button> : <div className="cart-product">{contents}</div>}
    {remove && <button type="button" className="icon-button" disabled={pending} aria-label={`Retirer ${title}`} onClick={remove}>
      <X size={16} aria-hidden="true" />
    </button>}
  </li>;
}
