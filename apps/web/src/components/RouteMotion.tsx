"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Motion that belongs to moving around the portal, in one place:
 *
 *  - a thin bar across the top from the click on a link until the next page
 *    has arrived, so a slow page never feels like a dead click;
 *  - the page's entrance, replayed on every navigation (CSS: .content.route-in);
 *  - headline numbers that count up to their value;
 *  - a soft cross-fade when the theme changes.
 *
 * All of it stands down under prefers-reduced-motion.
 */
export default function RouteMotion() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const first = useRef(true);

  // The bar starts on a click that will navigate inside the portal.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      let url: URL;
      try { url = new URL(a.href, window.location.href); } catch { return; }
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setState("loading");
    }
    // Capture phase: Next's <Link> has already called preventDefault by the
    // time a click bubbles this far.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The page arrived: finish the bar, replay the entrance, count the numbers.
  useEffect(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!first.current) {
      setState("done");
      timers.current.push(setTimeout(() => setState("idle"), 500));
    }

    const main = document.querySelector<HTMLElement>("main.content");
    if (main && !still && !first.current) {
      main.classList.remove("route-in");
      void main.offsetWidth; // restart the animation
      main.classList.add("route-in");
    }
    first.current = false;

    if (!still) {
      // Server-rendered numbers now; numbers a page fetches a moment later.
      for (const wait of [30, 700, 1600]) timers.current.push(setTimeout(countUp, wait));
    }
    return () => timers.current.forEach(clearTimeout);
  }, [pathname, search]);

  // A theme change cross-fades instead of snapping.
  useEffect(() => {
    const root = document.documentElement;
    let t: ReturnType<typeof setTimeout> | null = null;
    const seen = new MutationObserver(() => {
      root.classList.add("theme-fade");
      if (t) clearTimeout(t);
      t = setTimeout(() => root.classList.remove("theme-fade"), 420);
    });
    seen.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { seen.disconnect(); if (t) clearTimeout(t); };
  }, []);

  return <div className="route-bar" data-state={state} aria-hidden="true" />;
}

const counted = new WeakSet<Node>();

/**
 * Headline figures (a whole number, set large) run up from zero. The text node
 * is React's: each frame checks it still holds what was written here, and
 * stops if React has since rendered something else.
 */
function countUp() {
  const main = document.querySelector("main.content");
  if (!main) return;
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (counted.has(text) || !/^\d{1,6}$/.test(text.data.trim())) continue;
    const el = text.parentElement;
    if (!el || el.childNodes.length !== 1 || el.closest("input, textarea, select, button, [contenteditable]")) continue;
    if (parseFloat(getComputedStyle(el).fontSize) < 20) continue;
    found.push(text);
  }
  for (const text of found) {
    counted.add(text);
    const target = Number(text.data.trim());
    if (!target) continue;
    const original = text.data;
    const el = text.parentElement!;
    const width = el.getBoundingClientRect().width;
    // Hold the box at its final width so nothing beside it shifts.
    const inline = getComputedStyle(el).display === "inline";
    if (!inline) el.style.minWidth = `${width}px`;
    const started = performance.now();
    const duration = Math.min(900, 420 + target * 12);
    let last = "0";
    text.data = last;
    const step = (now: number) => {
      if (text.data !== last) return; // React rendered over it
      const p = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      last = p === 1 ? original : String(Math.round(target * eased));
      text.data = last;
      if (p < 1) requestAnimationFrame(step);
      else if (!inline) el.style.minWidth = "";
    };
    requestAnimationFrame(step);
  }
}
