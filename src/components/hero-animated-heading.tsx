"use client";

export function HeroAnimatedHeading() {
  return (
    <div className="w-full text-center">
      <h1 className="reveal reveal-d1 text-[2.05rem] sm:text-5xl lg:text-[3.5rem] font-bold tracking-[-0.035em] text-slate-950 dark:text-white text-center mx-auto max-w-[18ch] sm:max-w-3xl leading-[1.09]">
        <span className="block">Customers scan your QR.</span>
        <span className="block text-emerald-700 dark:text-emerald-400">
          Your printer prints automatically.
        </span>
      </h1>
    </div>
  );
}
