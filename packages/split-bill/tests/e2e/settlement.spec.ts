import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("split-bill-state"));
  await page.reload({ waitUntil: "networkidle" });
});

test("two people share an item, one pays — settles to a single transfer", async ({
  page,
}) => {
  const peopleSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "People" }) });
  const itemsSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Items" }) });
  const resultsSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Results" }) });

  // Add a second person and rename both deterministically.
  await page.getByRole("button", { name: "Add Person" }).click();
  const personInputs = peopleSection.getByRole("textbox");
  await expect(personInputs).toHaveCount(2);
  await personInputs.nth(0).fill("Alice");
  await personInputs.nth(0).blur();
  await personInputs.nth(1).fill("Bob");
  await personInputs.nth(1).blur();

  // Add a $20 item.
  await page.getByPlaceholder("Item name").fill("Dinner");
  await page.getByPlaceholder("Price").fill("20");
  await page.getByRole("button", { name: "Add", exact: true }).click();

  // Shared by Alice + Bob (item card's picker — Add form has its own).
  await itemsSection.getByRole("button", { name: "Split" }).last().click();
  await page.getByRole("checkbox", { name: "Alice" }).check();
  await page.getByRole("checkbox", { name: "Bob" }).check();
  // Close the dropdown by pressing Escape.
  await page.keyboard.press("Escape");

  // Paid by Alice. Payer is single-select by default → menuitemradio.
  await itemsSection.getByRole("button", { name: "Payer" }).last().click();
  await page.getByRole("menuitemradio", { name: "Alice" }).click();

  // Bob -> Alice $10.00 (each owes 10, Alice paid 20). Verify the transfer
  // line in the settlement section — the per-person breakdowns are
  // collapsed by default so their "Owes/Receives" text isn't visible.
  await expect(resultsSection.getByText("1 transaction needed")).toBeVisible();
  await expect(resultsSection.getByText("Bob → Alice")).toBeVisible();
});

test("single-person item: Shared-by + Paid-by hides the Amounts-paid detail", async ({
  page,
}) => {
  const itemsSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Items" }) });

  await page.getByPlaceholder("Item name").fill("Coffee");
  await page.getByPlaceholder("Price").fill("5");
  await page.getByRole("button", { name: "Add", exact: true }).click();

  // Pick You as the sole sharer and payer.
  await itemsSection.getByRole("button", { name: "Split" }).last().click();
  await page.getByRole("checkbox", { name: "You" }).check();
  await page.keyboard.press("Escape");

  await itemsSection.getByRole("button", { name: "Payer" }).last().click();
  // Basic-mode Payer is single-select → renders as a menuitemradio button.
  await page.getByRole("menuitemradio", { name: "You" }).click();

  // Single payer: no Amounts-paid breakdown.
  await expect(itemsSection.getByText("Amounts paid")).toBeHidden();
});

test("marking a transfer as paid persists and resets when the amount changes", async ({
  page,
}) => {
  const peopleSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "People" }) });
  const itemsSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Items" }) });
  const resultsSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Results" }) });

  await page.getByRole("button", { name: "Add Person" }).click();
  const personInputs = peopleSection.getByRole("textbox");
  await personInputs.nth(0).fill("Alice");
  await personInputs.nth(0).blur();
  await personInputs.nth(1).fill("Bob");
  await personInputs.nth(1).blur();

  await page.getByPlaceholder("Item name").fill("Dinner");
  await page.getByPlaceholder("Price").fill("20");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await itemsSection.getByRole("button", { name: "Split" }).last().click();
  await page.getByRole("checkbox", { name: "Alice" }).check();
  await page.getByRole("checkbox", { name: "Bob" }).check();
  await page.keyboard.press("Escape");
  await itemsSection.getByRole("button", { name: "Payer" }).last().click();
  await page.getByRole("menuitemradio", { name: "Alice" }).click();

  const paid = resultsSection.getByRole("checkbox", {
    name: "Bob paid Alice",
  });
  await expect(paid).not.toBeChecked();
  await paid.check();
  await expect(resultsSection.getByText("All payments settled!")).toBeVisible();

  // Survives a reload (persisted with the rest of the bill).
  await page.reload({ waitUntil: "networkidle" });
  await expect(paid).toBeChecked();

  // Changing the bill so the transfer amount moves un-marks it.
  // Textboxes in order: add-form name, add-form price, Dinner, Dinner price.
  const price = itemsSection.getByRole("textbox").nth(3);
  await expect(price).toHaveValue("20");
  await price.fill("30");
  await price.blur();

  await expect(paid).not.toBeChecked();
  await expect(resultsSection.getByText(/amount changed since/)).toBeVisible();
});
