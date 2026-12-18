import { test, expect } from "@playwright/test";
import { signIn, open } from "./support.js";

/**
 * A person using a keyboard or a screen reader (WCAG 2.2: 2.4.7 focus visible,
 * 1.3.1 and 4.1.2 names for fields). Found by the go-live check of 10 Dec 2026.
 */
const SCREENS = [
  "soa", "controls", "policies", "risks", "assets", "vendors", "tasks", "incidents", "reviews", "findings",
  "training", "objectives", "parties", "communications", "people", "escalation", "audit", "evidence",
];

test("every field on every list screen has a name a screen reader can read", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.request.post("/api/v1/demo", { data: {} });
  const unnamed: string[] = [];
  for (const screen of SCREENS) {
    await open(page, screen);
    await page.waitForTimeout(400);
    const found = await page.evaluate(() => {
      const nameOf = (el: Element): string => {
        const labelled = el.getAttribute("aria-labelledby");
        if (labelled) return labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
        const aria = el.getAttribute("aria-label")?.trim();
        if (aria) return aria;
        const labels = (el as HTMLInputElement).labels;
        if (labels && labels.length) return [...labels].map((l) => l.textContent ?? "").join(" ").trim();
        return el.getAttribute("title")?.trim() ?? "";
      };
      return [...document.querySelectorAll("main input, main select, main textarea")]
        .filter((el) => (el as HTMLInputElement).type !== "hidden" && (el as HTMLElement).offsetParent !== null)
        .filter((el) => !nameOf(el))
        .map((el) => `${el.tagName.toLowerCase()}.${el.className} ${el.getAttribute("placeholder") ?? el.getAttribute("type") ?? ""}`);
    });
    for (const f of new Set(found)) unnamed.push(`${screen}: ${f}`);
  }
  expect(unnamed).toEqual([]);
});

test("the status drop-down on Controls shows where the keyboard is", async ({ page }) => {
  await signIn(page);
  await open(page, "controls");
  const select = page.locator("select.status-select").first();
  await expect(select).toBeVisible();
  // A key press first, so the browser treats the focus that follows as the keyboard's.
  await page.keyboard.press("Shift");
  await select.focus();
  expect(await select.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  const shadow = await select.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).not.toBe("none");
});
