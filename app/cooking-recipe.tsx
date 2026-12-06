"use client";

import Image from "next/image";
import { Check, Utensils } from "lucide-react";
import { useState } from "react";
import type { CookingMeal } from "@/lib/cooking-planner";

export function CookingMealImage({ item }: { item: CookingMeal }) {
  const [failed, setFailed] = useState(false);
  return <span className="cooking-photo">
    {item.photo && !failed ? <Image src={item.photo} alt="" width={400} height={260} unoptimized draggable={false}
      onError={() => setFailed(true)} /> : <Utensils size={23} aria-hidden="true" />}
    {item.progress.status === "done" && <span className="cooking-watermark" aria-hidden="true"><Check /></span>}
  </span>;
}

export function CookingSteps({ steps, checked, disabled, onStep }: {
  steps: string[]; checked: number[]; disabled: boolean; onStep: (index: number, checked: boolean) => void;
}) {
  return <>
    <p className="muted small" role="status">{checked.length}/{steps.length} étapes cochées</p>
    <ol className="cooking-steps">{steps.map((step, index) => <li key={index}>
      <label><input type="checkbox" checked={checked.includes(index)} disabled={disabled}
        onChange={event => onStep(index, event.target.checked)} />
        <span><strong>{index + 1}.</strong> {step}</span>
      </label>
    </li>)}</ol>
  </>;
}
