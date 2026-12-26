import { test, expect } from "@playwright/test";
import { createTeX } from "@lsd-cat/tstex";
import { template } from "../src/template";

test("resume and evidence stay separate until explicitly saved", async ({
  page,
}) => {
  const profile = {
    name: "",
    education: "",
    contact: "",
    skills: ["Go"],
    graduation: null,
    claims: [],
    roles: ["Backend"],
    locations: ["India"],
    authorization: [],
    exclusions: [],
  };
  const writes: any[] = [];
  let release!: () => void;
  const saving = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "PUT") {
      writes.push(route.request().postDataJSON());
      await saving;
      if (writes.length === 2)
        return route.fulfill({
          status: 409,
          json: { detail: "Profile changed. Refresh before saving." },
          headers: { "Access-Control-Allow-Origin": "*" },
        });
    }
    return route.fulfill({
      json: { version: 0, profile, jobs: [], events: [], feeds: [] },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("/#session=test");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  const tex = template(
    {
      name: "Alex Student",
      contact: "alex@example.org",
      education: "B.Tech 2023 - 2027",
      skills: ["SQL", "Python"],
      bullets: [],
      method: "Local",
    },
    0,
  );
  const engine = createTeX({ texmf: "public/texmf/" });
  const { pdf } = await engine.compile({
    files: { "main.tex": tex },
    main: "main.tex",
    runs: 1,
  });
  await page.locator('input[accept*=".pdf"]').setInputFiles({
    name: "resume.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf!),
  });
  await page.getByText("Fill blank fields & merge skills").click();
  await expect(page.getByLabel("name", { exact: true })).toHaveValue(
    "Alex Student",
  );
  await expect(page.getByLabel("Graduation year")).toHaveValue("2027");
  await expect(page.getByLabel("Verified skills")).toHaveValue(
    "Go, SQL, Python",
  );
  await page.getByText("Evidence library (0)").click();
  await page.getByText("View prompt & JSON format").click();
  await expect(page.getByLabel("Agent prompt")).toHaveValue(/candidate_bullet/);
  const input = page.getByLabel("Project JSON", { exact: true });
  await input.fill("{}");
  await page.getByText("Preview changes").click();
  await expect(page.getByText(/needs a claims array/)).toBeVisible();
  const doc = {
    repository: "queue",
    project: {
      name: "Queue",
      fields: ["DevTools"],
      highlights: ["Retry handling"],
    },
    claims: [
      {
        draft_id: "a",
        evidence: [{ commit: "a".repeat(40), path: "queue.go" }],
        candidate_bullet: "Built queues",
        technologies_used: ["Go"],
        approved: true,
        public: true,
      },
      {
        draft_id: "b",
        evidence: [{ commit: "b".repeat(40), path: "test.go" }],
        candidate_bullet: "Added tests",
        technologies_used: ["SQL"],
      },
    ],
  };
  await input.fill(JSON.stringify(doc));
  await page.getByText("Preview changes").click();
  await page.getByText("Apply drafts").click();
  const checks = page.getByLabel("Approve all wording");
  await expect(checks.first()).not.toBeChecked();
  await page.getByRole("button", { name: "Approve all (2)" }).click();
  await expect(checks.first()).toBeChecked();
  await expect(checks.last()).toBeChecked();
  await expect(
    page.getByRole("button", { name: "All approved" }),
  ).toBeDisabled();
  await expect(
    page.getByLabel("Safe to share with free Gemini").last(),
  ).not.toBeChecked();
  await page.getByText("Undo bulk approval").click();
  await expect(checks.first()).not.toBeChecked();
  await checks.last().check();
  await page.getByRole("button", { name: "Approve all (1)" }).click();
  await page.getByText("Undo bulk approval").click();
  await expect(checks.last()).toBeChecked();
  await expect(checks.first()).not.toBeChecked();
  await checks.first().check();
  await page.getByLabel("Edit existing project JSON").selectOption("queue");
  await input.fill(
    (await input.inputValue()).replace("Built queues", "Built SQL queues"),
  );
  await page.getByText("Preview changes").click();
  await expect(page.getByText("0 new · 1 updated")).toBeVisible();
  await page.getByText("Apply drafts").click();
  await expect(checks.first()).not.toBeChecked();
  await expect(checks.last()).toBeChecked();
  expect(writes).toHaveLength(0);
  await page.getByText("Save profile", { exact: true }).first().click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(
    page.getByRole("button", { name: "Saving…" }).first(),
  ).toBeDisabled();
  await expect(page.getByText("Saving profile…")).toBeVisible();
  release();
  await expect(page.getByText("Profile saved", { exact: true })).toBeVisible();
  await page.getByText("Save profile", { exact: true }).last().click();
  await expect(page.getByRole("alert")).toContainText("Profile changed");
  await expect(
    page.getByText("Save profile", { exact: true }).last(),
  ).toBeEnabled();
  expect(writes[0].claims).toHaveLength(2);
  expect(writes[0].claims[0].public).toBe(false);
  expect(writes[0].claims[0].project.highlights).toEqual(["Retry handling"]);
});
