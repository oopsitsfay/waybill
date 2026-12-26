// The wax seal: our logo, and what breaks when an invoice is changed.
export default function Seal({ className, broken = false }: { className?: string; broken?: boolean }) {
  const wax = "M17 1l4 3 5-1 2 5 5 2-1 5 1 4-3 4 0 5-5 1-3 4-5-1-5 1-3-4-5-1 0-5-3-4 1-4-1-5 5-2 2-5 5 1z";
  const mark = <path d="M9.5 12l3.5 10.5 4-8 4 8L24.5 12" fill="none" stroke="var(--seal-mark)" strokeWidth="2.4" strokeLinecap="square" />;
  if (!broken) {
    return <svg className={className} viewBox="0 0 34 34" aria-hidden="true"><path d={wax} fill="var(--seal)" />{mark}</svg>;
  }
  const crack = "18 -2 15 8 20 14 14 21 18 27 15 36";
  return (
    <svg className={className} viewBox="-5 -2 44 38" aria-hidden="true">
      <clipPath id="left"><polygon points={`-5 -2 ${crack} -5 36`} /></clipPath>
      <clipPath id="right"><polygon points={`39 -2 ${crack} 39 36`} /></clipPath>
      <g transform="rotate(-9 17 34) translate(-3 0)"><g clipPath="url(#left)"><path d={wax} fill="var(--seal)" />{mark}</g></g>
      <g transform="rotate(9 17 34) translate(3 0)"><g clipPath="url(#right)"><path d={wax} fill="var(--seal)" />{mark}</g></g>
    </svg>
  );
}
