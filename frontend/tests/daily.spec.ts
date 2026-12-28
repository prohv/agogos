import { test, expect } from "@playwright/test";

test("open workspace, verify one page, open application without changing status", async ({
  page,
}) => {
  const calls: string[] = [];
  const job = {
    id: 1,
    state: "ready",
    score: 93,
    title: "Platform Intern",
    mode: "Remote",
    company: "Example",
    location: "India",
    url: "https://jobs.lever.co/example/1",
    reasons: ["SQL"],
    seen: 1,
    notes: "",
    outcome: "",
    resume: {
      id: 1,
      content: {
        name: "Test User",
        contact: "test_user@example.org",
        education: "Student 2027",
        skills: ["SQL"],
        method: "Local",
        bullets: [
          {
            id: "a",
            heading: "Database · Backend",
            section: "Projects",
            text: "Built a résumé parser's SQL reports.",
          },
        ],
      },
    },
  };
  await page.route("**/api/**", (route) => {
    if (route.request().method() !== "GET")
      calls.push(route.request().method());
    return route.fulfill({
      json: {
        jobs: [job],
        profile: { name: "Test User" },
        events: [],
        feeds: [{}],
        version: 1,
      },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.route(job.url, (route) => route.fulfill({ body: "Application" }));
  await page.goto("/");
  await expect(page.getByText("Sign in with Google")).toBeVisible();
  await page.goto("/?test=1#session=test");
  await page.getByLabel("Work mode").selectOption("On-site");
  await expect(page.getByText("Platform Intern")).toHaveCount(0);
  await page.getByLabel("Work mode").selectOption("Remote");
  await expect(
    page.getByText("Ready to apply", { exact: true }).last(),
  ).toBeVisible();
  await page.getByText("Platform Intern").click();
  await expect(page.getByText(/One page verified/)).toBeVisible({
    timeout: 20000,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "PDF" }).click(),
  ]);
  expect(download.suggestedFilename()).toContain(".pdf");
  await page.getByRole("button", { name: "Live activity" }).click();
  const activity = page.getByRole("dialog");
  await activity.getByRole("button", { name: /1 Ready/ }).click();
  await expect(activity.getByText("One-page PDF verified")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(activity).toBeHidden();
  await page.getByText("Open application").click();
  await expect(page.getByLabel("Application status")).toHaveValue("");
  expect(calls).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("mobile activity separates the running batch from queued jobs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/workspace*", (route) =>
    route.fulfill({
      json: {
        jobs: ["processing", "prepare"].map((state, id) => ({
          state,
          id: id + 1,
          title: "Role " + id,
          company: "Example",
          location: "India",
          reasons: [],
        })),
        version: 1,
        profile: {},
        feeds: [{}],
        events: [],
        quota: {},
        limit: 0,
      },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.goto("/?workspace#session=test");
  await expect(page.locator("header")).toHaveCSS(
    "background-color",
    "rgb(28, 32, 40)",
  );
  await expect(page.locator("link[rel=icon]")).toHaveAttribute(
    "href",
    "/agogos.svg",
  );
  await page.getByRole("button", { name: /Live activity/ }).click();
  const popup = page.getByRole("dialog");
  await expect(popup).toHaveCSS("background-color", "rgb(28, 32, 40)");
  await expect(popup.getByText(/Example · Role 0/)).toBeVisible();
  await popup.getByRole("button", { name: /1 Queued/ }).click();
  await expect(popup.getByText(/Example · Role 1/)).toBeVisible();
  await expect(popup.getByText(/Example · Role 0/)).toHaveCount(0);
  await popup.getByRole("button", { name: "Close activity" }).click();
  await expect(popup).toBeHidden();
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await page.reload();
  await expect(page.locator("header")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("leads can queue for preparation and discovery is controllable", async ({
  page,
}) => {
  await page.route("**/api/workspace*", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        jobs: [
          {
            id: 42,
            title: "SDE Intern",
            company: "Example",
            feed: "network:himalayas",
            url: "https://himalayas.app/jobs/42",
            state: "prepare",
            location: "India",
            mode: "Remote",
            score: 65,
            reasons: [],
            notes: "",
            seen: 1,
            outcome: "",
          },
        ],
        profile: { name: "Test" },
        version: 1,
        events: [],
        quota: {},
        limit: 0,
        discovery: {
          groups: { founders: ["wellfound.com"] },
          limit: 0,
          used: 0,
        },
        feeds: Array.from({ length: 502 }, (_, i) => ({
          key: "lever:company" + i,
          enabled: true,
          success: 0,
          error: "",
        })),
      },
    }),
  );
  await page.goto("/?test=1#session=test");
  await page.getByRole("button", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("link", { name: "Himalayas" })).toBeVisible();
  await page.route("**/api/jobs/42/detail", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { description: "", notes: "" },
    }),
  );
  await page.getByText("SDE Intern").click();
  await expect(page.getByRole("link", { name: "View listing" })).toBeVisible();
  await expect(page.getByText("Queued for resume preparation.")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/502 enabled/)).toBeVisible();
  await expect(page.getByText(/Set TAVILY_API_KEY/)).toBeVisible();
  await page.getByPlaceholder("Find a company board").fill("company501");
  await expect(page.getByText("lever:company501")).toBeVisible();
});

test("login uses device theme until overridden", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator(".login")).toHaveCSS(
    "background-color",
    "rgb(12, 18, 28)",
  );
  await page
    .getByRole("button", { name: "Switch to light mode" })
    .press("Enter");
  await page.reload();
  await expect(page.locator(".login")).toHaveCSS(
    "background-color",
    "rgb(250, 250, 247)",
  );
});

test("a stale listing remains in the resume library", async ({ page }) => {
  await page.route("**/api/workspace*", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        jobs: [
          {
            id: 88,
            state: "stale",
            title: "Stored internship",
            company: "Example",
            location: "India",
            mode: "Remote",
            url: "https://example.org/jobs/88",
            score: 75,
            reasons: [],
            notes: "",
            outcome: "",
            resume: {
              id: 12,
              content: {
                name: "Test Student",
                contact: "student@example.org",
                education: "B.Tech",
                method: "Local",
                skills: ["SQL"],
                bullets: [
                  {
                    id: "project",
                    section: "Projects",
                    heading: "Database",
                    text: "Built a SQL service.",
                  },
                ],
              },
            },
          },
        ],
        version: 1,
        profile: {},
        feeds: [],
        events: [],
        quota: {},
        limit: 0,
      },
    }),
  );
  await page.route("**/api/jobs/88/detail", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { notes: "", description: "" },
    }),
  );
  await page.goto("/#session=test");
  await page.getByRole("button", { name: "Résumés", exact: true }).click();
  await page.getByText("Stored internship").click();
  await expect(
    page.getByRole("link", { name: "PDF", exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await expect(
    page.getByRole("link", { name: "Open application" }),
  ).toHaveCount(0);
});

test("Gemini pauses in Settings and runs only from the listing button", async ({
  page,
}) => {
  let paused = false;
  let requests = 0;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/gemini" && request.method() === "PUT")
      paused = request.postDataJSON().paused;
    if (path === "/api/jobs/99/gemini" && request.method() === "POST")
      requests++;
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        jobs: [
          {
            id: 99,
            state: "ready",
            title: "Manual Gemini intern",
            company: "Example",
            location: "India",
            mode: "Remote",
            url: "https://example.org/jobs/99",
            score: 75,
            reasons: [],
            outcome: "",
          },
        ],
        profile: {},
        version: 1,
        feeds: [],
        events: [],
        limit: 20,
        quota: { gemini_paused: paused },
      },
    });
  });
  await page.goto("/#session=test");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Pause Gemini", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Resume Gemini", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await page.getByText("Manual Gemini intern").click();
  await expect(
    page.getByRole("button", { name: "Generate with Gemini" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("button", { name: "Resume Gemini", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Pause Gemini", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Discover", exact: true }).click();
  await page.getByText("Manual Gemini intern").click();
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Generate with Gemini" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gemini résumé prepared" }),
  ).toBeVisible();
  expect(requests).toBe(1);
});
