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
            heading: "Database",
            section: "Projects",
            text: "Built SQL reports.",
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
  await expect(page.getByRole("combobox")).toHaveValue("");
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
  await page.route("**/api/workspace", (route) =>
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
  await page.goto("/#session=test");
  await expect(page.locator("link[rel=icon]")).toHaveAttribute(
    "href",
    "/agogos.svg",
  );
  await page.getByRole("button", { name: /Live activity/ }).click();
  const popup = page.getByRole("dialog");
  await expect(popup.getByText(/Example · Role 0/)).toBeVisible();
  await popup.getByRole("button", { name: /1 Queued/ }).click();
  await expect(popup.getByText(/Example · Role 1/)).toBeVisible();
  await expect(popup.getByText(/Example · Role 0/)).toHaveCount(0);
  await popup.getByRole("button", { name: "Close activity" }).click();
  await expect(popup).toBeHidden();
});
