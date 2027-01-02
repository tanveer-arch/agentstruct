"use client";

import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { GithubIcon } from "@/components/ui/GithubIcon";
import { navLinks } from "@/lib/content";
import { cn } from "@/lib/utils";
import { BrandIcon } from "./BrandIcon";
import { Button } from "@/components/ui/Button";

/**
 * Minimal premium nav, mirroring the reference: wordmark left,
 * links centre, one quiet pill + one pink CTA right. Transparent
 * at the top, frosted once scrolled. Mobile menu is a real
 * accessible disclosure, not a dead hamburger.
 */
export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-50 transition-all duration-300",
        scrolled || open
          ? "border-b border-white/10 bg-ink/80 backdrop-blur-xl"
          : "border-b border-transparent bg-transparent",
      )}
    >
      <nav
        className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8"
        aria-label="Main navigation"
      >
        <a
          href="#top"
          className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-aqua"
          aria-label="Agenstruct, back to top"
        >
          <BrandIcon size={34} />
          <span className="font-display text-lg font-semibold tracking-tight text-mist">
            Agenstruct
          </span>
          <span className="hidden rounded-md border border-aqua-dim/30 bg-aqua-dim/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.14em] text-aqua-dim uppercase sm:inline-block">
            Pre-release
          </span>
        </a>

        <ul className="hidden items-center gap-7 lg:flex">
          {navLinks.map((link) => (
            <li key={link.href}>
              <a
                href={link.href}
                className="text-sm font-medium text-mist-dim underline-offset-4 transition-colors decoration-aqua-dim/60 hover:text-mist hover:underline focus-visible:outline-2 focus-visible:outline-aqua"
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="hidden items-center gap-6 lg:flex">
          <a
            href="https://github.com/tanveer-arch/agentstruct"
            aria-label="Agenstruct on GitHub"
            className="flex items-center gap-2 text-sm font-medium text-mist-dim transition-colors hover:text-mist focus-visible:outline-2 focus-visible:outline-aqua"
          >
            <GithubIcon className="h-4 w-4" />
            GitHub

          </a>
          <Button variant="primary" size="md" shape="rect" href="/studio/build">
            Get Started
          </Button>
        </div>

        <button
          type="button"
          className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/10 bg-white/5 text-mist lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <X className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Menu className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </nav>

      {open ? (
        <div
          id="mobile-menu"
          className="border-t border-white/10 bg-ink/95 px-4 pt-2 pb-6 backdrop-blur-xl lg:hidden"
        >
          <ul className="flex flex-col gap-1">
            {navLinks.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-xl px-4 py-3 text-base font-medium text-mist hover:bg-white/5"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col gap-2.5">
            <a
              href="https://github.com/tanveer-arch/agentstruct"
              aria-label="Agenstruct on GitHub"
              className="flex items-center gap-2 rounded-lg px-4 py-3 text-base font-medium text-mist-dim hover:bg-white/5 hover:text-mist"
            >
              <GithubIcon className="h-4 w-4" />
              GitHub
            </a>
            <Button
              variant="primary"
              size="lg"
              shape="rect"
              href="/studio/build"
              onClick={() => setOpen(false)}
            >
              Get Started
            </Button>
          </div>
        </div>
      ) : null}
    </header>
  );
}
