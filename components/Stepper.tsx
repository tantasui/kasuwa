const STEPS = ["Your details", "Pay", "Seller paid"];

/** Checkout progress. `at` is the current step (0–2); 3 means everything is done. */
export default function Stepper({ at }: { at: number }) {
  return (
    <ol className="stepper" aria-label="Checkout progress">
      {STEPS.map((label, i) => (
        <li key={label} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <span className="n" aria-hidden="true">{i < at ? "✓" : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}
