// Visual review: drives the real app on a 360×760 phone viewport and saves
// screenshots of every screen (teacher + head teacher, light, dark, Hindi, offline).
// Needs a freshly seeded API (python -m app.seed) and the built app being served.
// Usage: node scripts/screenshots.mjs <outDir> [baseUrl]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "screenshots";
const base = process.argv[3] ?? "http://localhost:5173";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 360, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  colorScheme: "light", locale: "en-IN", timezoneId: "Asia/Kolkata",
});
// Never reach external services from a test run: stub the WhatsApp link.
await ctx.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>stub</p>" }));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
let n = 0;
const shot = async (name, full = false) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, `${String(++n).padStart(2, "0")}-${name}.png`), fullPage: full });
};
const sheetScroll = (y) => page.evaluate((v) => { const b = document.querySelector(".sheet-body"); if (b) b.scrollTop = v; }, y);
const tab = (name) => page.getByRole("navigation").getByRole("button", { name }).click();

await page.goto(base);
await page.evaluate(() => { localStorage.clear(); indexedDB.databases?.().then((d) => d.forEach((x) => indexedDB.deleteDatabase(x.name))); });
await page.reload();
await shot("login");

// ------------------------------------------------------------ teacher
await page.getByRole("button", { name: /Meena Patil/ }).click();
await page.waitForSelector(".class-card");
await page.waitForSelector(".daybars");
await page.waitForTimeout(1500);
await shot("home", true);

await page.locator(".class-card").first().click();
await page.waitForSelector(".roster-row");
await page.locator(".topic-card").click();
await page.locator(".option").first().click();
await page.waitForTimeout(400);
await shot("class");

// Respond: suggested next steps, their evidence, and the teacher's decision.
await page.waitForSelector(".steps-panel");
await page.locator(".steps-panel").scrollIntoViewIfNeeded();
await shot("next-steps", true);
await page.locator(".step-card").first().getByRole("button", { name: /See why/ }).click();
await page.waitForSelector(".why-box");
await shot("next-step-why");
await sheetScroll(600);
await shot("next-step-evidence");
await page.getByRole("button", { name: /^Change$/ }).click();
await page.waitForSelector("#ns-text");
await shot("next-step-edit");
await page.locator(".sheet-body .text-btn").click();
await page.getByRole("button", { name: /Not this/ }).click();
await page.waitForSelector(".option");
await shot("next-step-reject");
await page.locator(".sheet-body .text-btn").click();
await page.locator(".sheet-foot").getByRole("button", { name: /Plan it/ }).click();
await page.waitForTimeout(900);
await page.locator(".steps-panel").scrollIntoViewIfNeeded();
await shot("next-step-planned");
await page.evaluate(() => window.scrollTo(0, 0));

await page.locator(".roster-main").first().click();
await page.waitForSelector(".choice");
await page.locator(".choice").nth(1).click();
await page.locator(".chip", { hasText: "Group activity" }).click();
await page.locator("#rec-note").fill("Used the neem tree and the goats outside the wall as her example.");
await shot("record-filled");
await page.getByRole("button", { name: /Save & next/ }).click();
await page.waitForTimeout(300);
await page.locator(".choice").first().click();
await page.getByRole("button", { name: /^Save$/ }).click();
await page.waitForTimeout(800);

// Consent: the class's last learner has no family consent yet. Capture it offline.
await ctx.setOffline(true);
await page.evaluate(() => window.dispatchEvent(new Event("offline")));
await page.getByRole("radio", { name: "Needs consent" }).click();
await page.waitForTimeout(300);
await shot("class-needs-consent");
await page.locator(".roster-main").first().click();
await page.waitForSelector(".notice");
await shot("consent-sheet-notice");
await page.locator("#c-name").fill("Lata Kale");
await page.locator(".chip", { hasText: "Mother" }).click();
await page.locator(".perm").nth(0).click();
await page.locator(".perm").nth(1).click();
await page.locator(".perm").nth(2).click();
await sheetScroll(520);
await shot("consent-sheet-choices");
await page.locator(".confirm input").check();
await sheetScroll(4000);
await shot("consent-sheet-confirm");
await page.getByRole("button", { name: /Save 3 change/ }).click();
await page.waitForTimeout(600);
await page.getByRole("radio", { name: "All" }).click();
await page.locator(".icon-btn[aria-label^='Notes']").last().click();
await page.waitForSelector(".profile");
await shot("learner-consent-offline", true);

await ctx.setOffline(false);
await page.evaluate(() => window.dispatchEvent(new Event("online")));
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Back" }).click();
await page.waitForSelector(".roster-row");
await page.locator(".icon-btn[aria-label^='Notes']").first().click();
await page.waitForSelector(".profile");
await page.waitForTimeout(600);
await shot("learner-history", true);

// Family update: compose, review, send (WhatsApp link is stubbed).
await page.getByRole("button", { name: "Share progress with family" }).click();
await page.waitForSelector(".bubble");
await shot("family-share-options");
await page.locator("#share-personal").fill("She explained the water cycle to the whole class with a drawing.");
await sheetScroll(4000);
await shot("family-share-message");
const popup = ctx.waitForEvent("page");
await page.getByRole("button", { name: "WhatsApp" }).click();
await (await popup).close();
await page.waitForTimeout(1200);
await page.locator(".share-history > summary").click();
await page.locator(".share-item > summary").first().click();
await page.waitForTimeout(300);
await page.locator(".family-card").scrollIntoViewIfNeeded();
await shot("learner-family-sent");

await tab(/^Today$/);
await shot("today");
await tab(/^Sync$/);
await shot("sync");

await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("radio", { name: /Dark/ }).click();
await page.keyboard.press("Escape");
await tab(/^Home$/);
await page.waitForSelector(".daybars");
await shot("home-dark", true);

await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("radio", { name: "हिं" }).click();
await page.getByRole("radio", { name: /Light|हल्का/ }).click();
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await shot("home-hindi", true);
await page.getByRole("button", { name: /खाता|Account/ }).click();
await page.getByRole("radio", { name: "EN" }).click();
await page.getByRole("button", { name: "Sign out", exact: true }).click();

// A new teacher with no class yet.
await page.getByRole("button", { name: /Kavita Deshpande/ }).click();
await page.waitForSelector(".empty");
await page.waitForTimeout(1200);
await shot("teacher-no-class");
await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("button", { name: "Sign out", exact: true }).click();

// ------------------------------------------------------------ head teacher
await page.getByRole("button", { name: /Sunita Kulkarni/ }).click();
await page.waitForSelector(".focus-card");
await page.waitForTimeout(1200);
await shot("school-overview", true);

await tab(/^Consent$/);
await page.waitForSelector(".roster-row");
await page.getByRole("radio", { name: /^3B/ }).click();
await page.waitForTimeout(600);
await shot("school-register");
await page.locator(".roster-main").nth(1).click();
await page.waitForSelector(".notice");
await sheetScroll(4000);
await page.locator(".ledger summary").click();
await sheetScroll(4000);
await shot("school-consent-history");
await page.keyboard.press("Escape");

await tab(/^Roster$/);
await page.waitForSelector(".dropzone");
await shot("roster-start", true);
await page.getByRole("button", { name: "Try a file with mistakes" }).click();
await page.waitForSelector(".issues");
await shot("roster-errors", true);
await page.getByRole("button", { name: "Other file" }).click();
await page.getByRole("button", { name: "Try a sample file" }).click();
await page.waitForSelector(".change-list");
await shot("roster-preview", true);
await page.getByRole("button", { name: /^Import \d+ change/ }).click();
await page.waitForSelector(".done-card");
await shot("roster-done");

await tab(/^Activity$/);
await page.waitForSelector(".audit-row");
await shot("activity", true);
await page.getByRole("radio", { name: "Family" }).click();
await page.waitForTimeout(800);
await shot("activity-family");

// Staffing: the imported class 4A has no teacher; Kavita has no class.
await tab(/^Overview$/);
await page.waitForSelector(".staff-row");
await page.waitForTimeout(800);
await shot("school-overview-staff", true);
await page.locator(".todo-warn").first().click();
await page.waitForSelector(".sheet-panel .perm");
await page.locator(".sheet-panel .perm", { hasText: "Kavita" }).click();
await page.waitForTimeout(900);
await shot("assign-class");
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await page.locator(".staff-row", { hasText: "Kavita" }).click();
await page.waitForSelector(".sheet-panel .perm");
await page.locator(".sheet-panel .perm", { hasText: "Class 3B" }).click();
await page.waitForTimeout(900);
await shot("assign-teacher");
await page.keyboard.press("Escape");
await page.waitForTimeout(600);

// Family data requests: a copy of the data, then an erasure.
await tab(/^Requests$/);
await page.waitForSelector(".empty");
await shot("requests-empty");
const newRequest = async (roll, kind, who, rel) => {
  await page.getByRole("button", { name: "New request" }).click();
  await page.getByPlaceholder("Search by name or roll number").fill(roll);
  await page.locator(".pick-row").first().click();
  await page.getByRole("radio", { name: new RegExp(kind) }).click();
  await page.locator("#dsr-who").fill(who);
  await page.locator(".sheet-panel .chip", { hasText: rel }).click();
};
await newRequest("3B-05", "Copy of data", "Kavita Jadhav", "Father");
await sheetScroll(4000);
await shot("request-form");
await page.getByRole("button", { name: "Record request" }).click();
await page.waitForSelector(".facts");
await page.getByRole("button", { name: "Prepare the copy" }).click();
await page.waitForSelector(".copy-ready");
await shot("request-copy-ready");
await page.getByRole("button", { name: "Mark as given to the family" }).click();
await page.waitForTimeout(800);
await newRequest("3B-06", "Erasure", "Sunil More", "Father");
await page.getByRole("button", { name: "Record request" }).click();
await page.waitForSelector(".danger-zone");
const child = (await page.locator(".danger-zone label strong").textContent()).trim();
await page.locator("#dsr-confirm").fill(child);
await sheetScroll(4000);
await shot("request-erasure");
await page.getByRole("button", { name: "Erase permanently" }).click();
await page.waitForSelector(".outcome");
await page.waitForTimeout(400);
await shot("request-erased");
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await shot("requests-list", true);
await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("radio", { name: /Dark/ }).click();
await page.keyboard.press("Escape");
await tab(/^Overview$/);
await page.waitForSelector(".focus-card");
await page.waitForTimeout(800);
await shot("school-overview-dark", true);
await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("radio", { name: /Light/ }).click();
await page.getByRole("button", { name: "Sign out", exact: true }).click();

// Kavita's phone picks up the new classes on its next sync.
await page.getByRole("button", { name: /Kavita Deshpande/ }).click();
await page.waitForSelector(".class-card");
await page.waitForTimeout(1500);
await shot("teacher-assigned", true);
await page.getByRole("button", { name: "Account" }).click();
await page.getByRole("button", { name: "Sign out", exact: true }).click();

// District officer: counts only.
await page.getByRole("button", { name: /District Officer/ }).click();
await page.waitForSelector(".school-card");
await page.waitForTimeout(1200);
await shot("district", true);

console.log(JSON.stringify({ shots: n, errors }, null, 2));
await browser.close();
